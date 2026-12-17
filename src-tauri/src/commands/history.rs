//! Desfazer ações do git usando o reflog (o "histórico de ações" do HEAD).
//!
//! - Desfazer commit / amend / cherry-pick / revert: `reset --soft` (as mudanças voltam
//!   para o stage, nada se perde).
//! - Desfazer checkout: volta para a branch anterior.
//! - Desfazer merge / pull / rebase / reset: `reset --keep` (move a branch de volta,
//!   mas recusa se isso fosse apagar alterações locais).

use crate::utils::git_command_async;
use serde::Serialize;

const DEFAULT_REFLOG_LIMIT: usize = 100;
const MAX_REFLOG_LIMIT: usize = 1000;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReflogEntry {
    /// Posição no reflog (0 = estado atual).
    pub index: usize,
    pub sha: String,
    /// Quando a ação aconteceu (segundos desde 1970).
    pub timestamp: i64,
    /// Ação como o git registrou, ex.: "commit (amend)", "checkout", "pull".
    pub action: String,
    /// Detalhe da ação, ex.: "moving from main to feature/x".
    pub message: String,
    /// Assunto do commit em que o HEAD ficou.
    pub subject: String,
    /// Categoria normalizada (commit, amend, checkout, reset, merge, pull, rebase, ...).
    pub kind: String,
}

#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UndoPreview {
    pub available: bool,
    /// Motivo para não poder desfazer (quando `available` é false).
    pub blocked_reason: Option<String>,
    pub kind: String,
    pub action: String,
    pub message: String,
    pub subject: String,
    pub timestamp: i64,
    pub current_sha: String,
    pub target_sha: String,
    pub target_subject: String,
    /// "soft", "keep" ou "checkout".
    pub mode: String,
    /// Branch (ou commit) para onde o checkout volta.
    pub checkout_target: Option<String>,
    /// O que vai ser desfeito já foi enviado ao remoto (exigirá force push).
    pub pushed: bool,
    /// Quantas entradas do reflog a ação ocupa (um rebase gera várias).
    pub steps: usize,
}

fn classify(action: &str) -> String {
    let action = action.to_lowercase();
    let kind = if action.starts_with("commit (amend)") {
        "amend"
    } else if action.starts_with("commit (initial)") {
        "initial"
    } else if action.starts_with("commit (merge)") {
        "merge"
    } else if action.starts_with("commit") {
        "commit"
    } else if action.starts_with("checkout") {
        "checkout"
    } else if action.starts_with("reset") {
        "reset"
    } else if action.starts_with("rebase") || (action.starts_with("pull") && action.contains("rebase")) {
        "rebase"
    } else if action.starts_with("merge") {
        "merge"
    } else if action.starts_with("pull") {
        "pull"
    } else if action.starts_with("cherry-pick") {
        "cherry-pick"
    } else if action.starts_with("revert") {
        "revert"
    } else if action.starts_with("branch") {
        "branch"
    } else {
        "other"
    };
    kind.to_string()
}

/// Lê uma linha do reflog no formato `sha\0HEAD@{timestamp}\0ação: detalhe\0assunto`.
fn parse_reflog(output: &str) -> Vec<ReflogEntry> {
    output
        .lines()
        .filter(|line| !line.trim().is_empty())
        .enumerate()
        .filter_map(|(index, line)| {
            let mut parts = line.splitn(4, '\0');
            let sha = parts.next()?.trim().to_string();
            let selector = parts.next().unwrap_or("");
            let reflog_subject = parts.next().unwrap_or("");
            let subject = parts.next().unwrap_or("").to_string();

            let timestamp = selector
                .rsplit_once('{')
                .and_then(|(_, rest)| rest.strip_suffix('}'))
                .and_then(|value| value.parse::<i64>().ok())
                .unwrap_or(0);
            let (action, message) = match reflog_subject.split_once(": ") {
                Some((action, message)) => (action.to_string(), message.to_string()),
                None => (reflog_subject.to_string(), String::new()),
            };

            Some(ReflogEntry {
                index,
                kind: classify(&action),
                sha,
                timestamp,
                action,
                message,
                subject,
            })
        })
        .collect()
}

async fn git_output(path: &str, args: &[&str]) -> Result<String, String> {
    let output = git_command_async(path)
        .args(args)
        .output()
        .await
        .map_err(|e| e.to_string())?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(clean_git_error(&message))
    }
}

async fn git_succeeds(path: &str, args: &[&str]) -> bool {
    git_command_async(path)
        .args(args)
        .output()
        .await
        .map(|output| output.status.success())
        .unwrap_or(false)
}

fn clean_git_error(message: &str) -> String {
    let text = message
        .lines()
        .map(|line| line.trim_start_matches("fatal: ").trim_start_matches("error: "))
        .filter(|line| !line.trim().is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if text.is_empty() {
        "O git não conseguiu concluir a operação".to_string()
    } else {
        text
    }
}

async fn read_reflog(path: &str, limit: usize) -> Result<Vec<ReflogEntry>, String> {
    let limit = limit.clamp(1, MAX_REFLOG_LIMIT).to_string();
    let output = git_command_async(path)
        .args([
            "reflog",
            "show",
            "--date=unix",
            "--format=%H%x00%gd%x00%gs%x00%s",
            "-n",
            &limit,
            "HEAD",
            "--",
        ])
        .output()
        .await
        .map_err(|e| e.to_string())?;
    // Repositório sem commits ainda: reflog vazio, não é erro.
    if !output.status.success() {
        return Ok(Vec::new());
    }
    Ok(parse_reflog(&String::from_utf8_lossy(&output.stdout)))
}

/// Merge, rebase, cherry-pick etc. em andamento bloqueiam o desfazer.
fn operation_in_progress(path: &str) -> Option<String> {
    let repo = git2::Repository::open(path).ok()?;
    match repo.state() {
        git2::RepositoryState::Clean => None,
        state => Some(format!("{state:?}")),
    }
}

fn plan_undo(entries: &[ReflogEntry]) -> UndoPreview {
    let Some(current) = entries.first() else {
        return UndoPreview {
            blocked_reason: Some("empty".to_string()),
            ..Default::default()
        };
    };

    let mut preview = UndoPreview {
        kind: current.kind.clone(),
        action: current.action.clone(),
        message: current.message.clone(),
        subject: current.subject.clone(),
        timestamp: current.timestamp,
        current_sha: current.sha.clone(),
        steps: 1,
        ..Default::default()
    };

    // Um rebase ocupa várias entradas seguidas: volta para antes da primeira.
    let mut steps = 1;
    if current.kind == "rebase" {
        while steps < entries.len() && entries[steps].kind == "rebase" {
            steps += 1;
        }
    }
    preview.steps = steps;

    if current.kind == "initial" {
        preview.blocked_reason = Some("initial".to_string());
        return preview;
    }

    let Some(target) = entries.get(steps) else {
        preview.blocked_reason = Some("empty".to_string());
        return preview;
    };
    preview.target_sha = target.sha.clone();
    preview.target_subject = target.subject.clone();

    match current.kind.as_str() {
        "checkout" => {
            // "moving from A to B" -> volta para A
            let from = current
                .message
                .strip_prefix("moving from ")
                .and_then(|rest| rest.rsplit_once(" to "))
                .map(|(from, _)| from.trim().to_string());
            match from {
                Some(from) if !from.is_empty() => {
                    preview.mode = "checkout".to_string();
                    preview.checkout_target = Some(from);
                }
                _ => {
                    preview.mode = "keep".to_string();
                }
            }
        }
        "commit" | "amend" | "cherry-pick" | "revert" => preview.mode = "soft".to_string(),
        _ => preview.mode = "keep".to_string(),
    }

    preview.available = true;
    preview
}

async fn build_preview(path: &str) -> Result<UndoPreview, String> {
    let entries = read_reflog(path, 200).await?;
    let mut preview = plan_undo(&entries);

    if let Some(state) = operation_in_progress(path) {
        preview.available = false;
        preview.blocked_reason = Some(format!("in_progress:{state}"));
        return Ok(preview);
    }

    if preview.available && preview.mode != "checkout" {
        // Se o commit atual já está no upstream e a ação volta para trás, vai exigir force push.
        let has_upstream = git_succeeds(path, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).await;
        if has_upstream {
            let current_pushed = git_succeeds(path, &["merge-base", "--is-ancestor", "HEAD", "@{u}"]).await;
            let target_contains_head =
                git_succeeds(path, &["merge-base", "--is-ancestor", "HEAD", &preview.target_sha]).await;
            preview.pushed = current_pushed && !target_contains_head;
        }
    }

    Ok(preview)
}

#[tauri::command]
pub async fn get_reflog(path: String, limit: Option<usize>) -> Result<Vec<ReflogEntry>, String> {
    read_reflog(&path, limit.unwrap_or(DEFAULT_REFLOG_LIMIT)).await
}

#[tauri::command]
pub async fn get_undo_preview(path: String) -> Result<UndoPreview, String> {
    build_preview(&path).await
}

/// Desfaz a última ação. `expected_sha` é o HEAD que a tela mostrou: se o repositório
/// mudou desde então, não faz nada (evita desfazer a ação errada).
#[tauri::command]
pub async fn undo_last_action(path: String, expected_sha: String) -> Result<UndoPreview, String> {
    let preview = build_preview(&path).await?;
    if !preview.available {
        return Err(preview
            .blocked_reason
            .clone()
            .unwrap_or_else(|| "Nada para desfazer".to_string()));
    }

    let head = git_output(&path, &["rev-parse", "HEAD"]).await?.trim().to_string();
    if head != expected_sha || head != preview.current_sha {
        return Err("changed".to_string());
    }

    match preview.mode.as_str() {
        "checkout" => {
            let target = preview.checkout_target.clone().unwrap_or_default();
            git_output(&path, &["checkout", &target]).await?;
        }
        "soft" => {
            git_output(&path, &["reset", "--soft", &preview.target_sha]).await?;
        }
        _ => {
            git_output(&path, &["reset", "--keep", &preview.target_sha]).await?;
        }
    }

    Ok(preview)
}

/// Volta o HEAD (e a branch atual) para um ponto do histórico.
/// mode: soft (mantém tudo no stage), mixed (mantém nos arquivos), keep (seguro), hard (descarta).
#[tauri::command]
pub async fn reset_to_commit(path: String, sha: String, mode: String) -> Result<(), String> {
    let flag = match mode.as_str() {
        "soft" => "--soft",
        "mixed" => "--mixed",
        "keep" => "--keep",
        "hard" => "--hard",
        _ => return Err("Modo de reset inválido".to_string()),
    };
    if sha.trim().is_empty() || sha.starts_with('-') {
        return Err("Commit inválido".to_string());
    }
    if let Some(state) = operation_in_progress(&path) {
        return Err(format!("in_progress:{state}"));
    }
    git_output(&path, &["reset", flag, &sha, "--"]).await.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(kind: &str, action: &str, message: &str, sha: &str) -> String {
        let _ = kind;
        format!("{sha}\0HEAD@{{1700000000}}\0{action}: {message}\0subject {sha}")
    }

    #[test]
    fn plans_soft_reset_for_commit() {
        let output = [
            entry("commit", "commit", "segundo", "b"),
            entry("commit", "commit", "primeiro", "a"),
        ]
        .join("\n");
        let entries = parse_reflog(&output);
        let plan = plan_undo(&entries);
        assert!(plan.available);
        assert_eq!(plan.mode, "soft");
        assert_eq!(plan.target_sha, "a");
        assert_eq!(entries[0].timestamp, 1700000000);
    }

    #[test]
    fn plans_checkout_back_to_previous_branch() {
        let output = [
            entry("", "checkout", "moving from main to feature/x", "b"),
            entry("", "commit", "c", "a"),
        ]
        .join("\n");
        let plan = plan_undo(&parse_reflog(&output));
        assert_eq!(plan.mode, "checkout");
        assert_eq!(plan.checkout_target.as_deref(), Some("main"));
    }

    #[test]
    fn groups_rebase_entries() {
        let output = [
            entry("", "rebase (finish)", "returning to refs/heads/x", "d"),
            entry("", "rebase (pick)", "c", "c"),
            entry("", "rebase (start)", "checkout main", "b"),
            entry("", "commit", "antes", "a"),
        ]
        .join("\n");
        let plan = plan_undo(&parse_reflog(&output));
        assert_eq!(plan.mode, "keep");
        assert_eq!(plan.steps, 3);
        assert_eq!(plan.target_sha, "a");
    }

    #[test]
    fn blocks_initial_commit() {
        let output = entry("", "commit (initial)", "primeiro", "a");
        let plan = plan_undo(&parse_reflog(&output));
        assert!(!plan.available);
        assert_eq!(plan.blocked_reason.as_deref(), Some("initial"));
    }
}
