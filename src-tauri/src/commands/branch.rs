use crate::{
    commands::{merge::resolve_worktree_path, repo::configure_git_auth_async},
    models::branch::{FileContentResponse, FileMetadataResponse},
    utils::git_command_async,
};
use base64::{engine::general_purpose, Engine as _};
use serde_json::json;
use std::io::{BufRead, Read};
use std::path::PathBuf;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};

const PREVIEW_MAX_BYTES: usize = 2 * 1024 * 1024;
const PREVIEW_MAX_LINES: usize = 1000;
const MINIFIED_LINE_LENGTH: usize = 10_000;

fn is_unsupported_extension(file_path: &str) -> bool {
    let extension = file_path
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        extension.as_str(),
        "zip"
            | "rar"
            | "7z"
            | "tar"
            | "gz"
            | "exe"
            | "bin"
            | "dll"
            | "so"
            | "dylib"
            | "mp4"
            | "mkv"
            | "mov"
            | "mp3"
            | "ogg"
            | "wav"
            | "avi"
            | "webm"
            | "pdf"
            | "doc"
            | "docx"
            | "xls"
            | "xlsx"
            | "ppt"
            | "pptx"
            | "ifc"
            | "bim"
            | "rvt"
            | "rfa"
            | "nwd"
            | "nwc"
            | "blend"
            | "fbx"
            | "obj"
            | "gltf"
            | "glb"
            | "3d"
            | "3dm"
            | "3mf"
            | "x3d"
            | "3ds"
            | "max"
            | "ma"
            | "mb"
            | "step"
            | "stp"
            | "iges"
            | "igs"
            | "dwg"
            | "dxf"
            | "e57"
            | "las"
            | "laz"
            | "psd"
            | "ai"
            | "skp"
            | "dae"
            | "stl"
    )
}

fn is_binary_bytes(bytes: &[u8]) -> bool {
    if bytes.contains(&0) {
        return true;
    }
    match std::str::from_utf8(bytes) {
        Ok(_) => false,
        Err(error) => error.error_len().is_some(),
    }
}

fn is_minified_text(bytes: &[u8]) -> bool {
    let text = match std::str::from_utf8(bytes) {
        Ok(text) => text,
        Err(_) => return false,
    };

    let lines: Vec<&str> = text.lines().collect();
    if lines.is_empty() {
        return false;
    }

    let max_line_length = lines.iter().map(|line| line.len()).max().unwrap_or(0);
    if max_line_length < MINIFIED_LINE_LENGTH {
        return false;
    }

    let non_empty_lines = lines.iter().filter(|line| !line.trim().is_empty()).count();
    non_empty_lines <= 3 || (max_line_length as f64 / text.len().max(1) as f64) >= 0.8
}

fn preview_text(bytes: &[u8]) -> (String, usize, bool) {
    let byte_limit = bytes.len() > PREVIEW_MAX_BYTES;
    let text = String::from_utf8_lossy(&bytes[..bytes.len().min(PREVIEW_MAX_BYTES)]);
    let mut content = String::new();
    let mut line_count = 0;
    let mut truncated = byte_limit;

    for line in text.split_inclusive('\n') {
        if line_count >= PREVIEW_MAX_LINES {
            truncated = true;
            break;
        }
        content.push_str(line);
        line_count += 1;
    }

    if !text.is_empty()
        && !text.ends_with('\n')
        && line_count < PREVIEW_MAX_LINES
        && content.len() < text.len()
    {
        content.push_str(&text[content.len()..]);
        line_count += 1;
    }

    if content.len() < text.len() {
        truncated = true;
    }

    (content, line_count, truncated)
}

async fn bounded_git_show(repo_path: &str, target: &str) -> Result<(Vec<u8>, bool), String> {
    let mut child = git_command_async(repo_path)
        .args(["show", target])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Não foi possível ler o arquivo".to_string())?;
    let mut bytes = Vec::with_capacity(PREVIEW_MAX_BYTES + 1);
    stdout
        .take((PREVIEW_MAX_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .await
        .map_err(|error| error.to_string())?;
    let truncated = bytes.len() > PREVIEW_MAX_BYTES;

    if truncated {
        let _ = child.kill().await;
    }

    let status = child.wait().await.map_err(|error| error.to_string())?;
    if !status.success() && !truncated {
        return Err("Não foi possível ler o arquivo na branch".to_string());
    }

    Ok((bytes, truncated))
}

async fn git_text_page(
    repo_path: &str,
    target: &str,
    start_line: usize,
) -> Result<(String, usize, bool), String> {
    let mut child = git_command_async(repo_path)
        .args(["show", target])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Não foi possível ler o arquivo".to_string())?;
    let mut reader = BufReader::new(stdout);
    let mut raw_line = Vec::new();
    let mut current_line = 0usize;
    let mut page_line_count = 0usize;
    let mut content = Vec::new();
    let mut has_more = false;

    loop {
        raw_line.clear();
        let bytes_read = reader
            .read_until(b'\n', &mut raw_line)
            .await
            .map_err(|error| error.to_string())?;
        if bytes_read == 0 {
            break;
        }

        if current_line < start_line {
            current_line += 1;
            continue;
        }

        if page_line_count >= PREVIEW_MAX_LINES
            || content.len().saturating_add(raw_line.len()) > PREVIEW_MAX_BYTES
        {
            has_more = true;
            break;
        }

        content.extend_from_slice(&raw_line);
        page_line_count += 1;
        current_line += 1;
    }

    if has_more {
        let _ = child.kill().await;
    }

    let status = child.wait().await.map_err(|error| error.to_string())?;
    if !status.success() && !has_more {
        return Err("Não foi possível ler o arquivo na branch".to_string());
    }

    Ok((
        String::from_utf8_lossy(&content).into_owned(),
        page_line_count,
        has_more,
    ))
}

async fn branch_file_size(repo_path: &str, target: &str) -> Result<usize, String> {
    let output = git_command_async(repo_path)
        .args(["cat-file", "-s", target])
        .output()
        .await
        .map_err(|error| error.to_string())?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse::<usize>()
        .map_err(|error| error.to_string())
}

/// De onde o conteúdo do arquivo é lido: de uma revisão do git (`<branch>:<arquivo>`)
/// ou direto do disco (working tree), usado quando a branch selecionada é a atual
/// para mostrar o arquivo como ele está agora, com as alterações não adicionadas.
enum FileSource {
    Git { repo_path: String, target: String },
    Worktree(PathBuf),
}

impl FileSource {
    fn new(repo_path: &str, branch: &str, file_path: &str, worktree: Option<bool>) -> Result<Self, String> {
        if worktree.unwrap_or(false) {
            let full = resolve_worktree_path(repo_path, file_path)?;
            if !full.is_file() {
                return Err(format!("Arquivo não encontrado: {}", file_path));
            }
            Ok(FileSource::Worktree(full))
        } else {
            Ok(FileSource::Git {
                repo_path: repo_path.to_string(),
                target: format!("{}:{}", branch, file_path),
            })
        }
    }

    async fn size(&self) -> Result<usize, String> {
        match self {
            FileSource::Git { repo_path, target } => branch_file_size(repo_path, target).await,
            FileSource::Worktree(full) => std::fs::metadata(full)
                .map(|metadata| metadata.len() as usize)
                .map_err(|error| error.to_string()),
        }
    }

    /// Primeiros bytes do arquivo (até `PREVIEW_MAX_BYTES`) e se ele passa disso.
    async fn sample(&self) -> Result<(Vec<u8>, bool), String> {
        match self {
            FileSource::Git { repo_path, target } => bounded_git_show(repo_path, target).await,
            FileSource::Worktree(full) => {
                let full = full.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let file = std::fs::File::open(&full).map_err(|error| error.to_string())?;
                    let mut bytes = Vec::with_capacity(PREVIEW_MAX_BYTES + 1);
                    file.take((PREVIEW_MAX_BYTES + 1) as u64)
                        .read_to_end(&mut bytes)
                        .map_err(|error| error.to_string())?;
                    let truncated = bytes.len() > PREVIEW_MAX_BYTES;
                    if truncated {
                        bytes.truncate(PREVIEW_MAX_BYTES);
                    }
                    Ok((bytes, truncated))
                })
                .await
                .map_err(|error| error.to_string())?
            }
        }
    }

    async fn text_page(&self, start_line: usize) -> Result<(String, usize, bool), String> {
        match self {
            FileSource::Git { repo_path, target } => git_text_page(repo_path, target, start_line).await,
            FileSource::Worktree(full) => {
                let full = full.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let file = std::fs::File::open(&full).map_err(|error| error.to_string())?;
                    read_text_page(std::io::BufReader::new(file), start_line)
                })
                .await
                .map_err(|error| error.to_string())?
            }
        }
    }
}

/// Mesma paginação de `git_text_page`, para um leitor síncrono (arquivo do disco).
fn read_text_page<R: BufRead>(mut reader: R, start_line: usize) -> Result<(String, usize, bool), String> {
    let mut raw_line = Vec::new();
    let mut current_line = 0usize;
    let mut page_line_count = 0usize;
    let mut content = Vec::new();
    let mut has_more = false;

    loop {
        raw_line.clear();
        let bytes_read = reader
            .read_until(b'\n', &mut raw_line)
            .map_err(|error| error.to_string())?;
        if bytes_read == 0 {
            break;
        }

        if current_line < start_line {
            current_line += 1;
            continue;
        }

        if page_line_count >= PREVIEW_MAX_LINES
            || content.len().saturating_add(raw_line.len()) > PREVIEW_MAX_BYTES
        {
            has_more = true;
            break;
        }

        content.extend_from_slice(&raw_line);
        page_line_count += 1;
        current_line += 1;
    }

    Ok((String::from_utf8_lossy(&content).into_owned(), page_line_count, has_more))
}

#[tauri::command]
pub async fn list_branches(path: String) -> Result<Vec<String>, String> {
    let output = git_command_async(&path)
        .arg("branch")
        .output()
        .await
        .map_err(|e| e.to_string())?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let raw = String::from_utf8_lossy(&output.stdout);
    let branches: Vec<String> = raw.lines().map(|line| line.trim().to_string()).collect();

    Ok(branches)
}

#[tauri::command]
pub async fn list_remote_branches(path: String) -> Result<Vec<String>, String> {
    let output = git_command_async(&path)
        .arg("branch")
        .arg("-r")
        .stdout(Stdio::piped())
        .output()
        .await
        .map_err(|e| e.to_string())?;

    if output.status.success() {
        let branches = String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(|line| line.trim().to_string())
            .filter(|s| !s.is_empty() && !s.contains("->"))
            .collect();
        Ok(branches)
    } else {
        let err_msg = String::from_utf8_lossy(&output.stderr);
        Err(format!("Erro ao listar branches remotas: {}", err_msg))
    }
}

#[tauri::command]
pub async fn get_branch_status(repo_path: String) -> Result<Vec<serde_json::Value>, String> {
    // Retorna: "nome| [ahead X, behind Y]" ou "nome|"
    let output = git_command_async(&repo_path)
        .args([
            "for-each-ref",
            "--format=%(refname:short)|%(upstream:track)|%(upstream)",
            "refs/heads/",
        ])
        .output()
        .await
        .map_err(|e| e.to_string())?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut branches = Vec::new();

    for line in stdout.lines() {
        let parts: Vec<&str> = line.split('|').collect();
        if parts.len() < 2 {
            continue;
        }

        let name = parts[0];
        let track = parts[1]; // Ex: "[ahead 1, behind 2]"

        let mut ahead = 0;
        let mut behind = 0;
        // `%(upstream:track)` fica vazio também quando a branch está em dia;
        // quem diz se existe upstream é `%(upstream)`.
        let has_upstream = parts.get(2).map(|upstream| !upstream.trim().is_empty()).unwrap_or(!track.is_empty());

        if has_upstream {
            for segment in track.trim_matches(|c| c == '[' || c == ']').split(',') {
                let s = segment.trim();
                if s.starts_with("ahead ") {
                    ahead = s["ahead ".len()..].parse::<u32>().unwrap_or(0);
                } else if s.starts_with("behind ") {
                    behind = s["behind ".len()..].parse::<u32>().unwrap_or(0);
                }
            }
        }

        branches.push(json!({
            "name": name,
            "ahead": ahead,
            "behind": behind,
            "hasUpstream": has_upstream
        }));
    }

    Ok(branches)
}

#[tauri::command]
pub async fn get_current_branch(path: String) -> Result<String, String> {
    let output = git_command_async(&path)
        .args(["rev-parse", "--abbrev-ref", "HEAD"])
        .output()
        .await
        .map_err(|e| e.to_string())?;

    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).trim().to_string());
    }

    let symbolic = git_command_async(&path)
        .args(["symbolic-ref", "--short", "-q", "HEAD"])
        .output()
        .await
        .map_err(|e| e.to_string())?;
    let name = String::from_utf8_lossy(&symbolic.stdout).trim().to_string();
    if symbolic.status.success() && !name.is_empty() {
        Ok(name)
    } else {
        Err(String::from_utf8_lossy(&output.stderr).to_string())
    }
}

#[tauri::command]
pub async fn checkout_branch(repo_path: String, branch: String) -> Result<String, String> {
    let output = git_command_async(&repo_path)
        .arg("checkout")
        .arg(&branch)
        .output()
        .await
        .map_err(|e| e.to_string())?;

    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).to_string())
    }
}

#[tauri::command]
pub async fn create_branch(
    repo_path: String,
    branch_name: String,
    branch_type: String,
    base_branch: String,
    checkout: bool,
) -> Result<String, String> {
    let full_branch_name = match branch_type.as_str() {
        "feature" => format!("feature/{}", branch_name),
        "hotfix" => format!("hotfix/{}", branch_name),
        "release" => format!("release/{}", branch_name),
        _ => branch_name.clone(),
    };

    let mut create_cmd = git_command_async(&repo_path);

    if checkout {
        create_cmd.args(["checkout", "-b", &full_branch_name, &base_branch]);
    } else {
        create_cmd.args(["branch", &full_branch_name, &base_branch]);
    }

    let output = create_cmd.output().await.map_err(|e| e.to_string())?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }
    Ok(full_branch_name)
}

#[tauri::command]
pub async fn checkout_remote_branch(
    repo_path: String,
    branch_name: String,
) -> Result<String, String> {
    let local_name = branch_name.replace("origin/", "");
    let output = git_command_async(&repo_path)
        .args([
            "checkout",
            "-b",
            &local_name,
            "--track",
            &format!("origin/{}", local_name),
        ])
        .output()
        .await
        .map_err(|e| e.to_string())?;

    if output.status.success() {
        Ok(format!("Sucesso: Branch {} criada.", local_name))
    } else {
        let err = String::from_utf8_lossy(&output.stderr).to_string();
        if err.contains("already exists") {
            let retry = git_command_async(&repo_path)
                .args(["checkout", &local_name])
                .output()
                .await
                .map_err(|e| e.to_string())?;
            if retry.status.success() {
                return Ok(format!("Alternado para branch local: {}", local_name));
            }
        }
        Err(err)
    }
}

#[tauri::command]
pub async fn delete_branch(path: String, branch: String, force: bool) -> Result<(), String> {
    let flag = if force { "-D" } else { "-d" };
    let output = git_command_async(&path)
        .args(["branch", flag, &branch])
        .output()
        .await
        .map_err(|e| e.to_string())?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }
    Ok(())
}

#[tauri::command]
pub async fn delete_remote_branch(
    path: String,
    branch: String,
    remote: Option<String>,
    token: Option<String>,
    provider: Option<String>,
) -> Result<(), String> {
    let remote_name = remote.unwrap_or_else(|| "origin".to_string());
    let output = configure_git_auth_async(git_command_async(&path), token, provider)
        .args(["push", &remote_name, "--delete", &branch])
        .output()
        .await
        .map_err(|e| e.to_string())?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }
    Ok(())
}

#[tauri::command]
pub async fn list_branch_files(path: String, branch: String) -> Result<Vec<String>, String> {
    let output = git_command_async(&path)
        .args(["ls-tree", "-r", "-z", "--name-only", &branch])
        .output()
        .await
        .map_err(|e| e.to_string())?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let raw = String::from_utf8_lossy(&output.stdout);
    let files: Vec<String> = raw
        .split('\0')
        .map(|line| line.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    Ok(files)
}

/// Arquivos que existem hoje na pasta do repositório (working tree): os versionados
/// e os novos ainda não adicionados, sem os ignorados pelo `.gitignore` e sem os
/// que foram apagados do disco.
#[tauri::command]
pub async fn list_worktree_files(path: String) -> Result<Vec<String>, String> {
    let output = git_command_async(&path)
        .args(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
        .output()
        .await
        .map_err(|e| e.to_string())?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let root = PathBuf::from(&path);
    let mut seen = std::collections::HashSet::new();
    let files = String::from_utf8_lossy(&output.stdout)
        .split('\0')
        .filter(|name| !name.is_empty())
        // Um arquivo em conflito aparece uma vez por estágio no índice.
        .filter(|name| seen.insert(name.to_string()))
        .filter(|name| root.join(name).is_file())
        .map(|name| name.to_string())
        .collect();

    Ok(files)
}

#[tauri::command]
pub async fn list_branch_files_with_size(
    path: String,
    branch: String,
) -> Result<Vec<(String, u64)>, String> {
    let output = git_command_async(&path)
        .args(["ls-tree", "-r", "-l", "-z", &branch])
        .output()
        .await
        .map_err(|e| e.to_string())?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let stdout = output.stdout;
    let mut files = Vec::new();

    for entry in stdout.split(|&b| b == 0) {
        if entry.is_empty() {
            continue;
        }

        let line = String::from_utf8_lossy(entry);

        if let Some((info, name)) = line.split_once('\t') {
            let parts: Vec<&str> = info.split_whitespace().collect();
            if parts.len() >= 4 {
                let size = parts[3].parse::<u64>().unwrap_or(0);
                files.push((name.to_string(), size));
            }
        }
    }

    Ok(files)
}

#[tauri::command]
pub async fn get_branch_file_content(
    path: String,
    branch: String,
    file_path: String,
    worktree: Option<bool>,
) -> Result<FileContentResponse, String> {
    let source = FileSource::new(&path, &branch, &file_path, worktree)?;
    let size = source.size().await?;
    let ext = file_path
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let is_image = matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "ico" | "gif" | "webp"
    );

    if is_unsupported_extension(&file_path) || (is_image && size > PREVIEW_MAX_BYTES) {
        return Ok(FileContentResponse {
            is_image: false,
            is_binary: true,
            is_previewable: false,
            content: String::new(),
            size,
            line_count: None,
            truncated: size > PREVIEW_MAX_BYTES,
            next_line: None,
        });
    }

    let (raw_bytes, byte_truncated) = source.sample().await?;
    let is_binary = is_binary_bytes(&raw_bytes);

    if is_image {
        let b64 = general_purpose::STANDARD.encode(raw_bytes);
        return Ok(FileContentResponse {
            is_image: true,
            is_binary: false,
            is_previewable: true,
            content: format!("data:image/{};base64,{}", ext, b64),
            size,
            line_count: None,
            truncated: byte_truncated,
            next_line: None,
        });
    }

    if is_binary {
        return Ok(FileContentResponse {
            is_image: false,
            is_binary: true,
            is_previewable: false,
            content: String::new(),
            size,
            line_count: None,
            truncated: byte_truncated,
            next_line: None,
        });
    }

    if is_minified_text(&raw_bytes) {
        return Ok(FileContentResponse {
            is_image: false,
            is_binary: false,
            is_previewable: false,
            content: String::new(),
            size,
            line_count: None,
            truncated: byte_truncated,
            next_line: None,
        });
    }

    let (content, line_count, has_more) = source.text_page(0).await?;
    Ok(FileContentResponse {
        is_image: false,
        is_binary: false,
        is_previewable: true,
        content,
        size,
        line_count: Some(line_count),
        truncated: has_more,
        next_line: has_more.then_some(line_count),
    })
}

#[tauri::command]
pub async fn get_branch_file_page(
    path: String,
    branch: String,
    file_path: String,
    start_line: usize,
    worktree: Option<bool>,
) -> Result<FileContentResponse, String> {
    let source = FileSource::new(&path, &branch, &file_path, worktree)?;
    let size = source.size().await?;

    if is_unsupported_extension(&file_path) {
        return Ok(FileContentResponse {
            is_image: false,
            is_binary: true,
            is_previewable: false,
            content: String::new(),
            size,
            line_count: None,
            truncated: false,
            next_line: None,
        });
    }

    let (sample, _) = source.sample().await?;
    if is_binary_bytes(&sample) || is_minified_text(&sample) {
        return Ok(FileContentResponse {
            is_image: false,
            is_binary: is_binary_bytes(&sample),
            is_previewable: false,
            content: String::new(),
            size,
            line_count: None,
            truncated: false,
            next_line: None,
        });
    }

    let (content, line_count, has_more) = source.text_page(start_line).await?;
    let next_line = has_more.then_some(start_line.saturating_add(line_count));
    Ok(FileContentResponse {
        is_image: false,
        is_binary: false,
        is_previewable: true,
        content,
        size,
        line_count: Some(line_count),
        truncated: has_more,
        next_line,
    })
}

#[tauri::command]
pub async fn get_file_metadata(
    path: String,
    branch: String,
    file_path: String,
    worktree: Option<bool>,
) -> Result<FileMetadataResponse, String> {
    let source = FileSource::new(&path, &branch, &file_path, worktree)?;
    let size = source.size().await?;

    if is_unsupported_extension(&file_path) {
        return Ok(FileMetadataResponse {
            size,
            is_binary: true,
            is_previewable: false,
        });
    }

    let (sample, _) = source.sample().await?;
    let is_binary = is_binary_bytes(&sample);
    let is_minified = !is_binary && is_minified_text(&sample);

    Ok(FileMetadataResponse {
        size,
        is_binary,
        is_previewable: !is_binary && !is_minified,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_limits_branch_content() {
        let content = (0..1200)
            .map(|line| format!("line-{line}\n"))
            .collect::<String>();
        let (_, line_count, truncated) = preview_text(content.as_bytes());

        assert_eq!(line_count, PREVIEW_MAX_LINES);
        assert!(truncated);
    }

    #[test]
    fn identifies_non_text_branch_files() {
        assert!(is_unsupported_extension("building.ifc"));
        assert!(is_unsupported_extension("manual.pdf"));
        assert!(!is_unsupported_extension("src/main.rs"));
        assert!(is_binary_bytes(&[0x00, 0x01, 0x02]));
    }

    #[test]
    fn identifies_minified_text_without_blocking_normal_code() {
        let minified = format!("{};", "const value = 1;".repeat(1_000));
        let normal = (0..200)
            .map(|line| format!("const value_{line} = {line};\n"))
            .collect::<String>();

        assert!(is_minified_text(minified.as_bytes()));
        assert!(!is_minified_text(normal.as_bytes()));
    }
}

/// Se a branch já existe no remoto (dá para abrir um pull request a partir dela).
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchPublishState {
    pub published: bool,
    pub has_remote: bool,
    /// Branch remota correspondente (ex.: "origin/feature-x"), se houver.
    pub remote_branch: Option<String>,
}

async fn git_ok(repo_path: &str, args: &[&str]) -> bool {
    git_command_async(repo_path)
        .args(args)
        .output()
        .await
        .map(|output| output.status.success())
        .unwrap_or(false)
}

async fn git_out(repo_path: &str, args: &[&str]) -> Option<String> {
    let output = git_command_async(repo_path).args(args).output().await.ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!text.is_empty()).then_some(text)
}

#[tauri::command]
pub async fn get_branch_publish_state(repo_path: String, branch: String) -> Result<BranchPublishState, String> {
    let branch = branch.trim().to_string();
    if branch.is_empty() || branch.starts_with('-') {
        return Err(format!("Branch inválida: {}", branch));
    }

    let has_remote = git_out(&repo_path, &["remote"]).await.is_some();
    let remote_ref_exists = |name: String| {
        let repo_path = repo_path.clone();
        async move { git_ok(&repo_path, &["show-ref", "--verify", "--quiet", &format!("refs/remotes/{}", name)]).await }
    };

    // Já é uma branch remota (ex.: clicou em "origin/feature").
    if remote_ref_exists(branch.clone()).await {
        return Ok(BranchPublishState { published: true, has_remote, remote_branch: Some(branch) });
    }

    // Upstream configurado e ainda existente no remoto (um upstream "gone" não conta).
    let upstream_spec = format!("refs/heads/{}@{{upstream}}", branch);
    if let Some(upstream) = git_out(&repo_path, &["rev-parse", "--abbrev-ref", &upstream_spec]).await {
        if remote_ref_exists(upstream.clone()).await {
            return Ok(BranchPublishState { published: true, has_remote, remote_branch: Some(upstream) });
        }
    }

    // Existe no origin mesmo sem tracking configurado.
    let origin_branch = format!("origin/{}", branch);
    if remote_ref_exists(origin_branch.clone()).await {
        return Ok(BranchPublishState { published: true, has_remote, remote_branch: Some(origin_branch) });
    }

    Ok(BranchPublishState { published: false, has_remote, remote_branch: None })
}

#[cfg(test)]
mod publish_state_tests {
    use super::*;
    use std::process::Command;

    fn git(dir: &std::path::Path, args: &[&str]) {
        let output = Command::new("git").current_dir(dir).args(args).output().unwrap();
        assert!(output.status.success(), "git {:?}: {}", args, String::from_utf8_lossy(&output.stderr));
    }

    #[test]
    fn detects_published_and_unpublished_branches() {
        let base = std::env::temp_dir().join(format!("devbrook-publish-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let remote = base.join("remote.git");
        let local = base.join("local");
        std::fs::create_dir_all(&base).unwrap();
        git(&base, &["init", "-q", "--bare", remote.to_str().unwrap()]);
        git(&base, &["clone", "-q", remote.to_str().unwrap(), local.to_str().unwrap()]);
        git(&local, &["config", "user.email", "t@t"]);
        git(&local, &["config", "user.name", "T"]);
        git(&local, &["checkout", "-qb", "main"]);
        std::fs::write(local.join("a.txt"), "a").unwrap();
        git(&local, &["add", "."]);
        git(&local, &["commit", "-qm", "a"]);
        git(&local, &["push", "-qu", "origin", "main"]);
        git(&local, &["checkout", "-qb", "feature/nova"]);
        std::fs::write(local.join("b.txt"), "b").unwrap();
        git(&local, &["add", "."]);
        git(&local, &["commit", "-qm", "b"]);

        let path = local.to_string_lossy().to_string();
        let run = |branch: &str| tauri::async_runtime::block_on(get_branch_publish_state(path.clone(), branch.to_string())).unwrap();

        let main = run("main");
        assert!(main.published && main.has_remote);
        assert_eq!(main.remote_branch.as_deref(), Some("origin/main"));
        let feature = run("feature/nova");
        assert!(!feature.published && feature.has_remote);
        assert!(run("origin/main").published);
        assert!(tauri::async_runtime::block_on(get_branch_publish_state(path.clone(), "--x".into())).is_err());

        git(&local, &["push", "-qu", "origin", "feature/nova"]);
        assert!(run("feature/nova").published);

        // get_branch_status: branch em dia continua com upstream
        let status = tauri::async_runtime::block_on(get_branch_status(path.clone())).unwrap();
        let main_status = status.iter().find(|b| b["name"] == "main").unwrap();
        assert_eq!(main_status["hasUpstream"], true);

        let _ = std::fs::remove_dir_all(&base);
    }
}
