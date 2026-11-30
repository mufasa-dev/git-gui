//! Terminal integrado: cada sessão é um shell rodando dentro de um PTY
//! (ConPTY no Windows, pty nativo no Linux/macOS). A saída é enviada ao
//! frontend pelo evento `terminal-output` (bytes em base64) e o fim do
//! processo pelo evento `terminal-exit`.

use base64::{engine::general_purpose::STANDARD, Engine as _};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ShellInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub args: Vec<String>,
    /// "powershell" | "cmd" | "bash" | "shell" — usado só para escolher o ícone.
    pub icon: String,
}

#[derive(Serialize, Clone)]
struct OutputPayload {
    id: String,
    data: String,
}

#[derive(Serialize, Clone)]
struct ExitPayload {
    id: String,
    code: Option<u32>,
}

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default)]
pub struct TerminalState {
    sessions: Arc<Mutex<HashMap<String, Session>>>,
}

fn shell(id: &str, name: &str, path: PathBuf, args: &[&str], icon: &str) -> ShellInfo {
    ShellInfo {
        id: id.to_string(),
        name: name.to_string(),
        path: path.to_string_lossy().to_string(),
        args: args.iter().map(|a| a.to_string()).collect(),
        icon: icon.to_string(),
    }
}

#[cfg(windows)]
fn find_in_path(exe: &str) -> Option<PathBuf> {
    let paths = std::env::var_os("PATH")?;
    std::env::split_paths(&paths)
        .map(|dir| dir.join(exe))
        .find(|candidate| candidate.is_file())
}

#[cfg(windows)]
fn find_git_bash() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    // A partir do git.exe no PATH: ...\Git\cmd\git.exe -> ...\Git\bin\bash.exe
    if let Some(git) = find_in_path("git.exe") {
        for dir in git.ancestors().skip(1).take(3) {
            candidates.push(dir.join("bin").join("bash.exe"));
        }
    }
    for var in ["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(dir) = std::env::var_os(var) {
            candidates.push(PathBuf::from(dir).join("Git").join("bin").join("bash.exe"));
        }
    }
    if let Some(dir) = std::env::var_os("LOCALAPPDATA") {
        candidates.push(
            PathBuf::from(dir)
                .join("Programs")
                .join("Git")
                .join("bin")
                .join("bash.exe"),
        );
    }

    candidates.into_iter().find(|p| p.is_file())
}

#[cfg(windows)]
fn detect_shells() -> Vec<ShellInfo> {
    let mut shells = Vec::new();
    let system_root = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    let system32 = system_root.join("System32");

    let windows_ps = system32
        .join("WindowsPowerShell")
        .join("v1.0")
        .join("powershell.exe");
    if windows_ps.is_file() {
        shells.push(shell("powershell", "PowerShell", windows_ps, &["-NoLogo"], "powershell"));
    } else if let Some(ps) = find_in_path("powershell.exe") {
        shells.push(shell("powershell", "PowerShell", ps, &["-NoLogo"], "powershell"));
    }

    if let Some(pwsh) = find_in_path("pwsh.exe") {
        shells.push(shell("pwsh", "PowerShell 7", pwsh, &["-NoLogo"], "powershell"));
    }

    if let Some(bash) = find_git_bash() {
        shells.push(shell("git-bash", "Git Bash", bash, &["--login", "-i"], "bash"));
    }

    let cmd = system32.join("cmd.exe");
    if cmd.is_file() {
        shells.push(shell("cmd", "CMD", cmd, &[], "cmd"));
    }

    shells
}

#[cfg(not(windows))]
fn detect_shells() -> Vec<ShellInfo> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(sh) = std::env::var_os("SHELL") {
        candidates.push(PathBuf::from(sh));
    }
    for p in [
        "/bin/zsh",
        "/usr/bin/zsh",
        "/bin/bash",
        "/usr/bin/bash",
        "/opt/homebrew/bin/fish",
        "/usr/local/bin/fish",
        "/usr/bin/fish",
        "/bin/sh",
    ] {
        candidates.push(PathBuf::from(p));
    }

    let mut seen_names: Vec<String> = Vec::new();
    let mut shells = Vec::new();
    for path in candidates.into_iter().filter(|p| p.is_file()) {
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        if name.is_empty() || seen_names.contains(&name) {
            continue;
        }
        seen_names.push(name.clone());
        let args: &[&str] = if name == "sh" { &[] } else { &["-l"] };
        let icon = if name == "bash" { "bash" } else { "shell" };
        shells.push(shell(&name, &name, path, args, icon));
    }
    shells
}

#[tauri::command]
pub fn list_terminal_shells() -> Vec<ShellInfo> {
    detect_shells()
}

#[tauri::command]
pub fn terminal_spawn(
    app: AppHandle,
    state: State<'_, TerminalState>,
    id: String,
    shell_id: String,
    cwd: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let shell = detect_shells()
        .into_iter()
        .find(|s| s.id == shell_id)
        .ok_or_else(|| format!("Shell não encontrado: {shell_id}"))?;

    let pair = native_pty_system()
        .openpty(PtySize {
            rows: rows.max(2),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Falha ao criar o terminal: {e}"))?;

    let mut cmd = CommandBuilder::new(&shell.path);
    for arg in &shell.args {
        cmd.arg(arg);
    }
    if Path::new(&cwd).is_dir() {
        cmd.cwd(&cwd);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "DevBrook");
    // Faz o Git Bash (login shell) continuar na pasta do projeto em vez de ir para o HOME.
    cmd.env("CHERE_INVOKING", "1");

    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Falha ao iniciar {}: {e}", shell.name))?;
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let killer = child.clone_killer();

    {
        let mut sessions = state.sessions.lock().map_err(|e| e.to_string())?;
        if let Some(mut old) = sessions.remove(&id) {
            let _ = old.killer.kill();
        }
        sessions.insert(
            id.clone(),
            Session {
                master: pair.master,
                writer,
                killer,
            },
        );
    }

    // Lê a saída do PTY e repassa ao frontend.
    let app_out = app.clone();
    let id_out = id.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 16 * 1024];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let _ = app_out.emit(
                        "terminal-output",
                        OutputPayload {
                            id: id_out.clone(),
                            data: STANDARD.encode(&buf[..n]),
                        },
                    );
                }
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
    });

    // Espera o processo terminar, limpa a sessão e avisa o frontend.
    let sessions = state.sessions.clone();
    std::thread::spawn(move || {
        let code = child.wait().ok().map(|status| status.exit_code());
        if let Ok(mut map) = sessions.lock() {
            map.remove(&id);
        }
        let _ = app.emit("terminal-exit", ExitPayload { id, code });
    });

    Ok(())
}

#[tauri::command]
pub fn terminal_write(state: State<'_, TerminalState>, id: String, data: String) -> Result<(), String> {
    let mut sessions = state.sessions.lock().map_err(|e| e.to_string())?;
    if let Some(session) = sessions.get_mut(&id) {
        session
            .writer
            .write_all(data.as_bytes())
            .map_err(|e| e.to_string())?;
        let _ = session.writer.flush();
    }
    Ok(())
}

#[tauri::command]
pub fn terminal_resize(
    state: State<'_, TerminalState>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let sessions = state.sessions.lock().map_err(|e| e.to_string())?;
    if let Some(session) = sessions.get(&id) {
        session
            .master
            .resize(PtySize {
                rows: rows.max(2),
                cols: cols.max(2),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn terminal_kill(state: State<'_, TerminalState>, id: String) -> Result<(), String> {
    let removed = state
        .sessions
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&id);
    if let Some(mut session) = removed {
        let _ = session.killer.kill();
        // Ao sair do escopo o PTY é fechado, encerrando também processos filhos do shell.
    }
    Ok(())
}
