//! Autoria por linha (`git blame`) para o visualizador de arquivos.

use crate::utils::git_command_async;
use serde::Serialize;
use std::collections::HashMap;

/// SHA usado pelo git para linhas ainda não commitadas.
const UNCOMMITTED_SHA: &str = "0000000000000000000000000000000000000000";

#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BlameCommit {
    pub sha: String,
    pub author: String,
    pub email: String,
    /// Segundos desde 1970.
    pub time: i64,
    pub summary: String,
    pub uncommitted: bool,
}

#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BlameResult {
    pub commits: Vec<BlameCommit>,
    /// Para cada linha do arquivo, o índice do commit em `commits`.
    pub lines: Vec<u32>,
}

fn is_header(line: &str) -> Option<&str> {
    let mut parts = line.split(' ');
    let sha = parts.next()?;
    let is_sha = sha.len() == 40 && sha.bytes().all(|b| b.is_ascii_hexdigit());
    let numbers = parts.next().map(|p| p.parse::<u32>().is_ok()).unwrap_or(false);
    (is_sha && numbers).then_some(sha)
}

/// Lê a saída de `git blame --porcelain`.
fn parse_porcelain(output: &str) -> BlameResult {
    let mut result = BlameResult::default();
    let mut index_by_sha: HashMap<String, u32> = HashMap::new();
    let mut current: Option<u32> = None;

    for line in output.split('\n') {
        if let Some(content) = line.strip_prefix('\t') {
            let _ = content;
            if let Some(index) = current {
                result.lines.push(index);
            }
            continue;
        }

        if let Some(sha) = is_header(line) {
            let index = *index_by_sha.entry(sha.to_string()).or_insert_with(|| {
                result.commits.push(BlameCommit {
                    sha: sha.to_string(),
                    uncommitted: sha == UNCOMMITTED_SHA,
                    ..Default::default()
                });
                (result.commits.len() - 1) as u32
            });
            current = Some(index);
            continue;
        }

        let Some(index) = current else { continue };
        let commit = &mut result.commits[index as usize];
        if let Some(value) = line.strip_prefix("author ") {
            commit.author = value.to_string();
        } else if let Some(value) = line.strip_prefix("author-mail ") {
            commit.email = value.trim_start_matches('<').trim_end_matches('>').to_string();
        } else if let Some(value) = line.strip_prefix("author-time ") {
            commit.time = value.parse().unwrap_or(0);
        } else if let Some(value) = line.strip_prefix("summary ") {
            commit.summary = value.to_string();
        }
    }

    result
}

/// `worktree`: autoria da cópia local (linhas alteradas aparecem como não commitadas);
/// senão, do conteúdo da branch.
#[tauri::command]
pub async fn blame_file(
    path: String,
    branch: String,
    worktree: bool,
    file_path: String,
) -> Result<BlameResult, String> {
    if file_path.trim().is_empty() || file_path.starts_with('-') {
        return Err("Arquivo inválido".to_string());
    }

    let mut cmd = git_command_async(&path);
    cmd.args(["-c", "core.quotepath=false", "blame", "--porcelain"]);
    if !worktree {
        if branch.trim().is_empty() || branch.starts_with('-') {
            return Err("Branch inválida".to_string());
        }
        cmd.arg(&branch);
    }
    cmd.arg("--").arg(&file_path);

    let output = cmd.output().await.map_err(|e| e.to_string())?;
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr);
        let message = message
            .lines()
            .map(|line| line.trim_start_matches("fatal: "))
            .collect::<Vec<_>>()
            .join(" ");
        return Err(if message.trim().is_empty() {
            "git blame falhou".to_string()
        } else {
            message
        });
    }

    Ok(parse_porcelain(&String::from_utf8_lossy(&output.stdout)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain_and_reuses_commits() {
        let a = "a".repeat(40);
        let b = "b".repeat(40);
        let output = format!(
            "{a} 1 1 2\nauthor Ana\nauthor-mail <ana@x.com>\nauthor-time 100\nsummary Primeiro\nfilename f\n\tlinha 1\n{a} 2 2\n\tlinha 2\n{b} 3 3 1\nauthor Bia\nauthor-mail <bia@x.com>\nauthor-time 200\nsummary Segundo\nfilename f\n\tlinha 3\n"
        );
        let result = parse_porcelain(&output);
        assert_eq!(result.commits.len(), 2);
        assert_eq!(result.lines, vec![0, 0, 1]);
        assert_eq!(result.commits[0].author, "Ana");
        assert_eq!(result.commits[0].email, "ana@x.com");
        assert_eq!(result.commits[1].time, 200);
    }
}
