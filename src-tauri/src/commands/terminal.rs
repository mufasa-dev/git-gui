use crate::utils::git_command;
use open;
use std::process::Command;

#[tauri::command]
pub fn open_console(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NEW_CONSOLE: abre o cmd numa janela própria. O caminho vai
        // como diretório de trabalho (e não na linha de comando), então
        // caracteres como `&` ou `|` no nome da pasta não viram comandos.
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
        Command::new("cmd.exe")
            .current_dir(&path)
            .creation_flags(CREATE_NEW_CONSOLE)
            .spawn()
            .map_err(|e| format!("Falha ao abrir o terminal: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        Command::new("gnome-terminal")
            .arg(format!("--working-directory={}", path))
            .spawn()
            .map_err(|e| format!("Falha ao abrir o terminal: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-a", "Terminal", &path])
            .spawn()
            .map_err(|e| format!("Falha ao abrir o terminal: {}", e))?;
    }

    Ok(())
}

#[tauri::command]
pub fn open_file_manager(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let program = "explorer";
    #[cfg(target_os = "linux")]
    let program = "xdg-open";
    #[cfg(target_os = "macos")]
    let program = "open";

    #[cfg(target_os = "windows")]
    let path = path.replace('/', "\\");
    #[cfg(not(target_os = "windows"))]
    let path = path;

    Command::new(program)
        .arg(&path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Falha ao abrir o gerenciador de arquivos: {}", e))
}

/// Só deixa abrir links web (e `mailto:`). `open::that` repassa o valor para o SO, que
/// também executaria caminhos locais (`C:\\...\\algo.exe`, `file://...`).
fn ensure_web_url(url: &str) -> Result<(), String> {
    let parsed = reqwest::Url::parse(url.trim()).map_err(|_| format!("URL inválida: {}", url))?;
    match parsed.scheme() {
        "http" | "https" | "mailto" => Ok(()),
        scheme => Err(format!("Esquema de URL não permitido: {}", scheme)),
    }
}

#[tauri::command]
pub fn open_browser(url: String) -> Result<(), String> {
    ensure_web_url(&url)?;
    open::that(url.trim()).map_err(|e| format!("Falha ao abrir o navegador: {}", e))
}

#[cfg(target_os = "windows")]
fn find_git_bash() -> Option<std::path::PathBuf> {
    use std::os::windows::process::CommandExt;
    use std::path::PathBuf;

    let mut candidates: Vec<PathBuf> = Vec::new();

    // A partir do `git.exe` no PATH: ...\Git\cmd\git.exe ou ...\Git\bin\git.exe
    if let Ok(output) = Command::new("where")
        .arg("git")
        .creation_flags(0x0800_0000)
        .output()
    {
        for line in String::from_utf8_lossy(&output.stdout).lines() {
            let git = PathBuf::from(line.trim());
            if let Some(root) = git.parent().and_then(|dir| dir.parent()) {
                candidates.push(root.join("git-bash.exe"));
            }
        }
    }

    for var in ["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(dir) = std::env::var_os(var) {
            candidates.push(PathBuf::from(dir).join("Git").join("git-bash.exe"));
        }
    }
    if let Some(dir) = std::env::var_os("LOCALAPPDATA") {
        candidates.push(
            PathBuf::from(dir)
                .join("Programs")
                .join("Git")
                .join("git-bash.exe"),
        );
    }

    candidates.into_iter().find(|path| path.is_file())
}

#[tauri::command]
pub fn open_git_bash(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let git_bash = find_git_bash().ok_or_else(|| {
            "Git Bash não encontrado. Instale o Git for Windows ou verifique se o git está no PATH."
                .to_string()
        })?;
        Command::new(git_bash)
            .current_dir(&path)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Falha ao abrir o Git Bash: {}", e))
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Err("O Git Bash só está disponível no Windows.".to_string())
    }
}

#[tauri::command]
pub fn open_claude_code_terminal(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "\"Claude Code\"", "cmd", "/K", "claude"])
            .current_dir(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "macos")]
    {
        let escaped_path = path.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!(
            "tell application \"Terminal\" to do script \"cd \\\"{}\\\" && claude\"",
            escaped_path
        );
        Command::new("osascript")
            .args(["-e", &script])
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "linux")]
    {
        Command::new("x-terminal-emulator")
            .args(["-e", "bash", "-lc", "claude"])
            .current_dir(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
pub async fn open_repo_in_browser(path: String) -> Result<(), String> {
    // roda git config pra pegar a URL remota
    let output = git_command(&path)
        .args(["config", "--get", "remote.origin.url"])
        .output()
        .map_err(|e| format!("Erro ao executar git: {}", e))?;

    if !output.status.success() {
        return Err("Não foi possível obter remote.origin.url".into());
    }

    let url = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if url.is_empty() {
        return Err("Nenhuma URL encontrada para remote.origin.url".into());
    }

    // converte URLs SSH → HTTPS
    let mut web_url = remote_to_web_url(&url);

    // remove sufixo .git
    if web_url.ends_with(".git") {
        web_url = web_url.trim_end_matches(".git").to_string();
    }

    // valida qual serviço é
    if web_url.contains("github.com") {
        // já tá certo
    } else if web_url.contains("gitlab.com") {
        // já tá certo
    } else if web_url.contains("dev.azure.com") || web_url.contains("visualstudio.com") {
        // Azure DevOps → já acessível direto
    } else {
        return Err(format!("Serviço Git desconhecido: {}", web_url));
    }

    // abre no navegador
    ensure_web_url(&web_url)?;
    open::that(&web_url).map_err(|e| format!("Falha ao abrir o navegador: {}", e))?;

    Ok(())
}

/// Converte a URL do remote em uma URL web.
/// `git@github.com:user/repo.git` → `https://github.com/user/repo.git`
/// `ssh://git@host/user/repo.git` → `https://host/user/repo.git`
/// `git@ssh.dev.azure.com:v3/org/proj/repo` → `https://dev.azure.com/org/proj/_git/repo`
/// `https://user@host/...` → `https://host/...`
fn remote_to_web_url(url: &str) -> String {
    let url = url.trim();
    let (host, path) = if let Some(rest) = url.strip_prefix("ssh://") {
        let rest = rest.split_once('@').map(|(_, r)| r).unwrap_or(rest);
        rest.split_once('/').unwrap_or((rest, ""))
    } else if let Some(rest) = url.strip_prefix("git@") {
        // Formato scp: só o primeiro ':' separa host e caminho.
        rest.split_once(':').unwrap_or((rest, ""))
    } else if let Some(rest) = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://")) {
        let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
        let host = authority.rsplit_once('@').map(|(_, h)| h).unwrap_or(authority);
        (host, path)
    } else {
        return url.to_string();
    };

    let host = host.split(':').next().unwrap_or(host); // remove porta (ex.: :22)

    if host == "ssh.dev.azure.com" {
        // v3/{org}/{project}/{repo}
        let parts: Vec<&str> = path.trim_start_matches("v3/").split('/').collect();
        if let [org, project, repo] = parts.as_slice() {
            return format!("https://dev.azure.com/{org}/{project}/_git/{repo}");
        }
    }

    format!("https://{host}/{path}")
}

#[cfg(test)]
mod tests {
    use super::{ensure_web_url, remote_to_web_url};

    #[test]
    fn converts_scp_style_ssh_remote() {
        assert_eq!(
            remote_to_web_url("git@github.com:user/repo.git"),
            "https://github.com/user/repo.git"
        );
    }

    #[test]
    fn converts_ssh_scheme_remote() {
        assert_eq!(
            remote_to_web_url("ssh://git@gitlab.com:22/user/repo.git"),
            "https://gitlab.com/user/repo.git"
        );
        assert_eq!(
            remote_to_web_url("git@ssh.dev.azure.com:v3/org/proj/repo"),
            "https://dev.azure.com/org/proj/_git/repo"
        );
    }

    #[test]
    fn strips_credentials_from_https_remote() {
        assert_eq!(
            remote_to_web_url("https://org@dev.azure.com/org/proj/_git/repo"),
            "https://dev.azure.com/org/proj/_git/repo"
        );
        assert_eq!(
            remote_to_web_url("https://github.com/user/repo"),
            "https://github.com/user/repo"
        );
    }

    #[test]
    fn only_web_urls_are_allowed() {
        assert!(ensure_web_url("https://github.com").is_ok());
        assert!(ensure_web_url("mailto:alguem@exemplo.com").is_ok());
        assert!(ensure_web_url("file:///C:/Windows/System32/calc.exe").is_err());
        assert!(ensure_web_url("C:\\Windows\\System32\\calc.exe").is_err());
    }
}
