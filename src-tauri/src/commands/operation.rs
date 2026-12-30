//! Operação do git parada no meio (merge, rebase, cherry-pick ou revert): estado atual
//! para a faixa de aviso, e as ações continuar, pular e abortar. Também reverte commits.
//!
//! O resultado é decidido pelo estado do repositório, não pelo texto do git. A exceção é o
//! revert sem efeito, que não deixa rastro no estado (ver `nothing_to_commit`).

use crate::utils::git_command;
use git2::{Repository, RepositoryState};
use serde::Serialize;
use std::path::Path;

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OperationInfo {
    /// "merge", "squash", "rebase", "cherry-pick" ou "revert".
    pub kind: String,
    pub conflicted_files: Vec<String>,
    /// Passo atual e total (só no rebase).
    pub step: Option<usize>,
    pub total: Option<usize>,
    /// Branch sendo rebaseada (durante o rebase o HEAD fica solto).
    pub branch: Option<String>,
    /// Commit em que a operação parou.
    pub commit_sha: Option<String>,
    pub commit_subject: Option<String>,
    /// Mensagem preparada pelo git para o commit que conclui a operação.
    pub message: Option<String>,
    /// Sem conflitos e sem nada no stage: não sobrou mudança para commitar.
    pub empty: bool,
    pub can_skip: bool,
}

/// `status`: "done" (terminou), "conflict" (parou com conflitos), "empty" (não há nada
/// para commitar) ou "stopped" (o git parou de propósito, ex.: `edit` num rebase interativo).
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OperationResult {
    pub status: String,
    pub conflicted_files: Vec<String>,
}

impl OperationResult {
    pub(crate) fn new(status: &str, conflicted_files: Vec<String>) -> Self {
        Self { status: status.to_string(), conflicted_files }
    }
}

fn read_trimmed(path: &Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_string())
}

/// (tipo, faz parte de uma sequência de commits)
fn operation_kind(repo: &Repository) -> Option<(&'static str, bool)> {
    match repo.state() {
        RepositoryState::Merge => Some(("merge", false)),
        RepositoryState::Rebase
        | RepositoryState::RebaseInteractive
        | RepositoryState::RebaseMerge => Some(("rebase", true)),
        RepositoryState::CherryPick => Some(("cherry-pick", false)),
        RepositoryState::CherryPickSequence => Some(("cherry-pick", true)),
        RepositoryState::Revert => Some(("revert", false)),
        RepositoryState::RevertSequence => Some(("revert", true)),
        // Sequência em que o commit atual já foi feito à mão, mas ainda faltam outros.
        RepositoryState::Clean => {
            let todo = read_trimmed(&repo.path().join("sequencer").join("todo"))?;
            match todo.split_whitespace().next()? {
                "pick" | "p" => Some(("cherry-pick", true)),
                "revert" => Some(("revert", true)),
                _ => None,
            }
        }
        _ => None,
    }
}

fn conflicts(repo: &Repository) -> Result<Vec<String>, String> {
    let mut index = repo.index().map_err(|e| e.to_string())?;
    index.read(true).map_err(|e| e.to_string())?;
    let mut files: Vec<String> = index
        .conflicts()
        .map_err(|e| e.to_string())?
        .filter_map(|conflict| conflict.ok())
        .filter_map(|conflict| conflict.our.or(conflict.their).or(conflict.ancestor))
        .map(|entry| String::from_utf8_lossy(&entry.path).to_string())
        .collect();
    files.sort();
    files.dedup();
    Ok(files)
}

fn nothing_staged(repo: &Repository) -> bool {
    let tree = repo.head().ok().and_then(|head| head.peel_to_tree().ok());
    repo.diff_tree_to_index(tree.as_ref(), None, None)
        .map(|diff| diff.deltas().len() == 0)
        .unwrap_or(false)
}

fn prepared_message(git_dir: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(git_dir.join("MERGE_MSG")).ok()?;
    let message = strip_comments(&raw);
    (!message.is_empty()).then_some(message)
}

fn strip_comments(raw: &str) -> String {
    raw.lines()
        .filter(|line| !line.starts_with('#'))
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

/// Quantos commits o rebase já alcançou e o total. Lê as listas em vez de `msgnum`/`end`
/// porque esses também contam as linhas `exec` (ver `commands::rebase`).
fn rebase_progress(dir: &Path) -> Option<(usize, usize)> {
    let commits = |name: &str| {
        std::fs::read_to_string(dir.join(name)).ok().map(|text| {
            text.lines()
                .filter(|line| {
                    let command = line.split_whitespace().next().unwrap_or("#");
                    !command.starts_with('#')
                        && !matches!(command, "exec" | "x" | "label" | "l" | "reset" | "t" | "update-ref" | "u" | "noop" | "break" | "b")
                })
                .count()
        })
    };
    let done = commits("done")?;
    let total = done + commits("git-rebase-todo").unwrap_or(0);
    (done > 0).then_some((done, total))
}

/// `git merge --squash` não deixa MERGE_HEAD: o único sinal é a mensagem preparada
/// junto de conflitos ou de mudanças no stage ainda sem commit.
fn squash_message(repo: &Repository) -> Option<String> {
    if repo.state() != RepositoryState::Clean {
        return None;
    }
    let raw = std::fs::read_to_string(repo.path().join("SQUASH_MSG")).ok()?;
    let pending = conflicts(repo).map(|files| !files.is_empty()).unwrap_or(false) || !nothing_staged(repo);
    pending.then(|| strip_comments(&raw)).filter(|message| !message.is_empty())
}

pub(crate) fn pending_squash_message(repo_path: &str) -> Option<String> {
    squash_message(&Repository::open(repo_path).ok()?)
}

pub(crate) fn read_operation(repo_path: &str) -> Result<Option<OperationInfo>, String> {
    let repo = Repository::open(repo_path).map_err(|e| e.to_string())?;
    let squash = squash_message(&repo);
    let (kind, sequence) = match operation_kind(&repo) {
        Some(found) => found,
        None if squash.is_some() => ("squash", false),
        None => return Ok(None),
    };
    let git_dir = repo.path();

    let (mut step, mut total, mut branch) = (None, None, None);
    let mut stopped = None;
    if kind == "rebase" {
        let merge_dir = git_dir.join("rebase-merge");
        // O rebase tem dois formatos em disco, conforme o backend usado pelo git.
        let (dir, step_file, total_file, commit_file) = if merge_dir.is_dir() {
            (merge_dir, "msgnum", "end", "stopped-sha")
        } else {
            (git_dir.join("rebase-apply"), "next", "last", "original-commit")
        };
        step = read_trimmed(&dir.join(step_file)).and_then(|value| value.parse().ok());
        total = read_trimmed(&dir.join(total_file)).and_then(|value| value.parse().ok());
        if let Some((current, all)) = rebase_progress(&dir) {
            (step, total) = (Some(current), Some(all));
        }
        // "detached HEAD" quando o rebase não partiu de uma branch.
        branch = read_trimmed(&dir.join("head-name"))
            .and_then(|name| name.strip_prefix("refs/heads/").map(str::to_string));
        stopped = read_trimmed(&dir.join(commit_file))
            .or_else(|| read_trimmed(&git_dir.join("REBASE_HEAD")));
    }
    let head_file = match kind {
        "merge" => Some("MERGE_HEAD"),
        "cherry-pick" => Some("CHERRY_PICK_HEAD"),
        "revert" => Some("REVERT_HEAD"),
        _ => None,
    };
    if let Some(file) = head_file {
        stopped = read_trimmed(&git_dir.join(file));
    }
    let commit = stopped
        .as_deref()
        .and_then(|text| text.lines().next())
        .and_then(|sha| repo.revparse_single(sha).ok())
        .and_then(|object| object.peel_to_commit().ok());

    let conflicted_files = conflicts(&repo)?;
    let empty = conflicted_files.is_empty() && nothing_staged(&repo);

    Ok(Some(OperationInfo {
        kind: kind.to_string(),
        step,
        total,
        branch,
        commit_sha: commit.as_ref().map(|commit| commit.id().to_string()),
        commit_subject: commit.as_ref().map(|commit| {
            String::from_utf8_lossy(commit.message_bytes())
                .lines()
                .next()
                .unwrap_or_default()
                .to_string()
        }),
        message: match kind {
            "rebase" => None,
            "squash" => squash,
            _ => prepared_message(git_dir),
        },
        can_skip: sequence || (empty && kind != "merge"),
        empty,
        conflicted_files,
    }))
}

pub(crate) fn run_git(repo_path: &str, args: &[&str]) -> Result<(bool, String), String> {
    let output = git_command(repo_path)
        .args(args)
        // `--continue` abriria o editor de mensagem; "true" aceita a mensagem como está.
        .env("GIT_EDITOR", "true")
        // Mensagens em inglês, qualquer que seja o idioma da máquina.
        .env("LANGUAGE", "en")
        .output()
        .map_err(|e| e.to_string())?;
    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    Ok((output.status.success(), text.trim().to_string()))
}

/// O git recusou o commit porque o resultado é igual ao que já existe.
fn nothing_to_commit(text: &str) -> bool {
    ["nothing to commit", "nothing added to commit", "no changes added to commit"]
        .iter()
        .any(|phrase| text.contains(phrase))
}

/// Confere em que pé o repositório ficou depois de um comando.
pub(crate) fn outcome(repo_path: &str, (success, text): (bool, String)) -> Result<OperationResult, String> {
    match read_operation(repo_path)? {
        Some(info) if !info.conflicted_files.is_empty() => {
            Ok(OperationResult::new("conflict", info.conflicted_files))
        }
        None if success => Ok(OperationResult::new("done", vec![])),
        Some(_) if success => Ok(OperationResult::new("stopped", vec![])),
        Some(info) if info.empty && info.kind != "merge" => Ok(OperationResult::new("empty", vec![])),
        _ if text.is_empty() => Err("O git não concluiu a operação".to_string()),
        _ => Err(text),
    }
}

/// `expected` é a operação que a tela mostrava: se mudou por fora, não faz nada.
fn require_operation(repo_path: &str, expected: &str) -> Result<OperationInfo, String> {
    match read_operation(repo_path)? {
        Some(info) if info.kind == expected => Ok(info),
        _ => Err("A operação mudou ou já terminou fora do app. Confira o estado atual.".to_string()),
    }
}

pub(crate) fn continue_blocking(repo_path: &str, kind: &str, message: Option<String>) -> Result<OperationResult, String> {
    let info = require_operation(repo_path, kind)?;
    if !info.conflicted_files.is_empty() {
        return Ok(OperationResult::new("conflict", info.conflicted_files));
    }
    if info.empty && matches!(kind, "cherry-pick" | "revert") && info.commit_sha.is_some() {
        return Ok(OperationResult::new("empty", vec![]));
    }

    if kind == "squash" {
        // Não existe `git merge --squash --continue`: um commit comum conclui.
        let message = message
            .filter(|text| !text.trim().is_empty())
            .or(info.message)
            .unwrap_or_default();
        let result = run_git(repo_path, &["commit", "-m", &message])?;
        return outcome(repo_path, result);
    }

    // No rebase cada commit mantém a própria mensagem.
    let message = message.filter(|text| !text.trim().is_empty() && kind != "rebase");
    if let (Some(message), Some(_)) = (message, &info.commit_sha) {
        let result = run_git(repo_path, &["commit", "-m", &message])?;
        if !result.0 || read_operation(repo_path)?.is_none() {
            return outcome(repo_path, result);
        }
    }
    let result = run_git(repo_path, &[kind, "--continue"])?;
    outcome(repo_path, result)
}

pub(crate) fn skip_blocking(repo_path: &str, kind: &str) -> Result<OperationResult, String> {
    if !require_operation(repo_path, kind)?.can_skip {
        return Err("Esta operação não permite pular o commit atual.".to_string());
    }
    if kind == "rebase" {
        super::rebase::prepare_skip(repo_path)?;
    }
    let result = run_git(repo_path, &[kind, "--skip"])?;
    outcome(repo_path, result)
}

pub(crate) fn abort_blocking(repo_path: &str, kind: &str) -> Result<(), String> {
    require_operation(repo_path, kind)?;
    let args: &[&str] = if kind == "squash" { &["reset", "--merge"] } else { &[kind, "--abort"] };
    let (success, text) = run_git(repo_path, args)?;
    if !success {
        return Err(text);
    }
    if kind == "squash" {
        clear_squash_message(repo_path);
    }
    Ok(())
}

fn revert_blocking(repo_path: &str, hash: &str, mainline: Option<u32>) -> Result<OperationResult, String> {
    if hash.is_empty() || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Commit inválido".to_string());
    }
    if let Some(info) = read_operation(repo_path)? {
        return Err(format!(
            "Já existe um {} em andamento. Conclua ou aborte antes de reverter um commit.",
            info.kind
        ));
    }
    if !run_git(repo_path, &["merge-base", "--is-ancestor", hash, "HEAD"])?.0 {
        return Err("Este commit não faz parte da branch atual, então não há o que reverter nela.".to_string());
    }

    let parent = mainline.map(|parent| parent.to_string());
    let mut args = vec!["revert", "--no-edit"];
    if let Some(parent) = &parent {
        args.extend(["-m", parent.as_str()]);
    }
    args.push(hash);
    let result = run_git(repo_path, &args)?;
    let no_effect = !result.0 && nothing_to_commit(&result.1);

    // Falhou sem conflito (ex.: mudanças já desfeitas): não deixa um revert pela metade.
    let resolved = match outcome(repo_path, result) {
        Err(_) if no_effect => Ok(OperationResult::new("empty", vec![])),
        other => other,
    };
    let conflicted = matches!(&resolved, Ok(result) if result.status == "conflict");
    let done = matches!(&resolved, Ok(result) if result.status == "done");
    if !conflicted && !done && read_operation(repo_path)?.is_some() {
        run_git(repo_path, &["revert", "--abort"])?;
    }
    resolved
}

pub(crate) fn clear_squash_message(repo_path: &str) {
    if let Ok(repo) = Repository::open(repo_path) {
        let _ = std::fs::remove_file(repo.path().join("SQUASH_MSG"));
    }
}

pub(crate) async fn blocking<T, F>(task: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_operation(repo_path: String) -> Result<Option<OperationInfo>, String> {
    blocking(move || read_operation(&repo_path)).await
}

#[tauri::command]
pub async fn continue_operation(
    repo_path: String,
    kind: String,
    message: Option<String>,
) -> Result<OperationResult, String> {
    blocking(move || continue_blocking(&repo_path, &kind, message)).await
}

#[tauri::command]
pub async fn skip_operation(repo_path: String, kind: String) -> Result<OperationResult, String> {
    blocking(move || skip_blocking(&repo_path, &kind)).await
}

#[tauri::command]
pub async fn abort_operation(repo_path: String, kind: String) -> Result<(), String> {
    blocking(move || abort_blocking(&repo_path, &kind)).await
}

/// Cria um commit que desfaz `hash` na branch atual. `mainline` é obrigatório para
/// commits de merge: qual pai é a linha principal (-m).
#[tauri::command]
pub async fn revert_commit(
    repo_path: String,
    hash: String,
    mainline: Option<u32>,
) -> Result<OperationResult, String> {
    blocking(move || revert_blocking(&repo_path, &hash, mainline)).await
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    pub(crate) struct TestRepo(pub(crate) PathBuf);

    impl TestRepo {
        pub(crate) fn new() -> Self {
            let id = NEXT.fetch_add(1, Ordering::SeqCst);
            let dir = std::env::temp_dir().join(format!("devbrook-op-{}-{id}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let repo = TestRepo(dir);
            repo.git(&["init", "-q", "-b", "main"]);
            for (key, value) in [
                ("user.name", "Teste"),
                ("user.email", "teste@example.com"),
                ("commit.gpgsign", "false"),
                ("core.autocrlf", "false"),
            ] {
                repo.git(&["config", key, value]);
            }
            repo.commit("a.txt", "base\n", "base");
            repo
        }
        pub(crate) fn path(&self) -> &str {
            self.0.to_str().unwrap()
        }
        pub(crate) fn git(&self, args: &[&str]) -> String {
            let (ok, text) = run_git(self.path(), args).unwrap();
            assert!(ok, "git {args:?}: {text}");
            text
        }
        /// Para comandos que devem parar com conflito.
        pub(crate) fn git_fails(&self, args: &[&str]) {
            assert!(!run_git(self.path(), args).unwrap().0, "git {args:?} deveria falhar");
        }
        pub(crate) fn write(&self, file: &str, text: &str) {
            std::fs::write(self.0.join(file), text).unwrap();
        }
        pub(crate) fn read(&self, file: &str) -> String {
            std::fs::read_to_string(self.0.join(file)).unwrap()
        }
        pub(crate) fn commit(&self, file: &str, text: &str, message: &str) -> String {
            self.write(file, text);
            self.git(&["add", "."]);
            self.git(&["commit", "-q", "-m", message]);
            self.git(&["rev-parse", "HEAD"])
        }
        pub(crate) fn resolve(&self, file: &str, text: &str) {
            self.write(file, text);
            self.git(&["add", file]);
        }
        pub(crate) fn subject(&self) -> String {
            self.git(&["log", "-1", "--format=%s"])
        }
        pub(crate) fn operation(&self) -> Option<OperationInfo> {
            read_operation(self.path()).unwrap()
        }
        /// `feature` com dois commits que conflitam com a `main`.
        pub(crate) fn diverged(&self) {
            self.git(&["checkout", "-q", "-b", "feature"]);
            self.commit("a.txt", "feature 1\n", "feature 1");
            self.commit("a.txt", "feature 2\n", "feature 2");
            self.git(&["checkout", "-q", "main"]);
            self.commit("a.txt", "main\n", "main 1");
        }
    }

    impl Drop for TestRepo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn clean_repository_has_no_operation() {
        assert!(TestRepo::new().operation().is_none());
    }

    #[test]
    fn merge_uses_given_message() {
        let repo = TestRepo::new();
        repo.diverged();
        repo.git_fails(&["merge", "feature"]);
        let info = repo.operation().unwrap();
        assert_eq!((info.kind.as_str(), info.can_skip), ("merge", false));
        assert_eq!(info.conflicted_files, ["a.txt"]);
        assert_eq!(info.message.as_deref(), Some("Merge branch 'feature'"));

        // Com conflito pendente, continuar não faz nada.
        assert_eq!(continue_blocking(repo.path(), "merge", None).unwrap().status, "conflict");
        repo.resolve("a.txt", "ok\n");
        let result = continue_blocking(repo.path(), "merge", Some("Minha mensagem".into())).unwrap();
        assert_eq!(result.status, "done");
        assert_eq!(repo.subject(), "Minha mensagem");
        assert_eq!(repo.git(&["log", "-1", "--format=%P"]).split(' ').count(), 2);
    }

    #[test]
    fn merge_default_message_even_when_result_equals_head() {
        let repo = TestRepo::new();
        repo.diverged();
        repo.git_fails(&["merge", "feature"]);
        repo.resolve("a.txt", "main\n");
        assert_eq!(continue_blocking(repo.path(), "merge", None).unwrap().status, "done");
        assert_eq!(repo.git(&["log", "-1", "--format=%B"]), "Merge branch 'feature'");
    }

    #[test]
    fn rebase_continue_skip_and_abort() {
        for merge_backend in [true, false] {
            let backend = if merge_backend { "--merge" } else { "--apply" };
            let repo = TestRepo::new();
            repo.diverged();
            repo.git(&["checkout", "-q", "feature"]);
            let before = repo.git(&["rev-parse", "HEAD"]);
            repo.git_fails(&["rebase", backend, "main"]);
            let info = repo.operation().unwrap();
            assert_eq!((info.kind.as_str(), info.can_skip), ("rebase", true));
            assert_eq!((info.step, info.total), (Some(1), Some(2)));
            assert_eq!(info.branch.as_deref(), Some("feature"));
            assert_eq!(info.commit_subject.as_deref(), Some("feature 1"));

            abort_blocking(repo.path(), "rebase").unwrap();
            assert!(repo.operation().is_none());
            assert_eq!(repo.git(&["rev-parse", "HEAD"]), before);

            repo.git_fails(&["rebase", backend, "main"]);
            repo.resolve("a.txt", "outro\n");
            // Continua e para no conflito do commit seguinte.
            let next = continue_blocking(repo.path(), "rebase", Some("ignorada".into())).unwrap();
            assert_eq!(next.status, "conflict");
            assert_eq!(repo.operation().unwrap().step, Some(2));
            assert_eq!(repo.subject(), "feature 1");
            assert_eq!(skip_blocking(repo.path(), "rebase").unwrap().status, "done");
            assert_eq!(repo.subject(), "feature 1");
            assert_eq!(repo.git(&["branch", "--show-current"]), "feature");
        }
    }

    #[test]
    fn rebase_continues_when_resolution_leaves_no_change() {
        let repo = TestRepo::new();
        repo.git(&["checkout", "-q", "-b", "feature"]);
        repo.commit("a.txt", "feature\n", "feature");
        repo.git(&["checkout", "-q", "main"]);
        repo.commit("a.txt", "main\n", "main 1");
        repo.git(&["checkout", "-q", "feature"]);
        repo.git_fails(&["rebase", "main"]);
        repo.resolve("a.txt", "main\n");
        assert!(repo.operation().unwrap().empty);
        assert_eq!(continue_blocking(repo.path(), "rebase", None).unwrap().status, "done");
        assert_eq!(repo.subject(), "main 1");
    }

    #[test]
    fn cherry_pick_empty_after_resolution_can_be_skipped() {
        let repo = TestRepo::new();
        repo.diverged();
        repo.git_fails(&["cherry-pick", "feature"]);
        assert!(!repo.operation().unwrap().can_skip);
        repo.resolve("a.txt", "main\n");
        assert_eq!(continue_blocking(repo.path(), "cherry-pick", None).unwrap().status, "empty");
        assert!(repo.operation().unwrap().can_skip);
        assert_eq!(skip_blocking(repo.path(), "cherry-pick").unwrap().status, "done");
        assert_eq!(repo.subject(), "main 1");
    }

    #[test]
    fn cherry_pick_sequence_continues_after_message() {
        let repo = TestRepo::new();
        repo.diverged();
        repo.git_fails(&["cherry-pick", "feature~1", "feature"]);
        repo.resolve("a.txt", "x\n");
        let result = continue_blocking(repo.path(), "cherry-pick", Some("editada".into())).unwrap();
        assert_eq!(result.status, "conflict");
        assert_eq!(repo.subject(), "editada");
        // Commit feito à mão no meio da sequência: ela ainda é reconhecida.
        repo.resolve("a.txt", "y\n");
        repo.git(&["commit", "-q", "-m", "manual"]);
        if repo.operation().is_some() {
            assert_eq!(continue_blocking(repo.path(), "cherry-pick", None).unwrap().status, "done");
        }
        assert!(repo.operation().is_none());
    }

    #[test]
    fn reverts_commit() {
        let repo = TestRepo::new();
        let hash = repo.commit("a.txt", "novo\n", "muda a");
        assert_eq!(revert_blocking(repo.path(), &hash, None).unwrap().status, "done");
        assert_eq!(repo.read("a.txt"), "base\n");
        assert_eq!(repo.subject(), "Revert \"muda a\"");
        // Já desfeito: nada a reverter, e nenhum revert fica pela metade.
        assert_eq!(revert_blocking(repo.path(), &hash, None).unwrap().status, "empty");
        assert!(repo.operation().is_none());
        repo.write("solto.txt", "x");
        assert_eq!(revert_blocking(repo.path(), &hash, None).unwrap().status, "empty");
    }

    #[test]
    fn revert_conflict_then_continue_or_abort() {
        let repo = TestRepo::new();
        let hash = repo.commit("a.txt", "dois\n", "dois");
        repo.commit("a.txt", "três\n", "tres");
        let result = revert_blocking(repo.path(), &hash, None).unwrap();
        assert_eq!((result.status.as_str(), result.conflicted_files.len()), ("conflict", 1));
        assert!(revert_blocking(repo.path(), &hash, None).is_err());
        assert!(abort_blocking(repo.path(), "merge").is_err());
        abort_blocking(repo.path(), "revert").unwrap();
        assert_eq!(repo.read("a.txt"), "três\n");

        revert_blocking(repo.path(), &hash, None).unwrap();
        repo.resolve("a.txt", "final\n");
        assert_eq!(continue_blocking(repo.path(), "revert", None).unwrap().status, "done");
        assert_eq!(repo.subject(), "Revert \"dois\"");
    }

    #[test]
    fn reverts_merge_with_mainline() {
        let repo = TestRepo::new();
        repo.git(&["checkout", "-q", "-b", "feature"]);
        repo.commit("b.txt", "b\n", "b");
        repo.git(&["checkout", "-q", "main"]);
        repo.git(&["merge", "-q", "--no-ff", "--no-edit", "feature"]);
        let hash = repo.git(&["rev-parse", "HEAD"]);
        assert!(revert_blocking(repo.path(), &hash, None).is_err());
        assert_eq!(revert_blocking(repo.path(), &hash, Some(1)).unwrap().status, "done");
        assert!(!repo.0.join("b.txt").exists());
    }

    #[test]
    fn revert_refuses_unsafe_cases() {
        let repo = TestRepo::new();
        repo.diverged();
        let other = repo.git(&["rev-parse", "feature"]);
        assert!(revert_blocking(repo.path(), &other, None).is_err());
        assert!(revert_blocking(repo.path(), "--abort", None).is_err());
        // Alteração local no mesmo arquivo continua intacta.
        let head = repo.git(&["rev-parse", "HEAD"]);
        repo.write("a.txt", "local\n");
        assert!(revert_blocking(repo.path(), &head, None).is_err());
        assert_eq!(repo.read("a.txt"), "local\n");
        assert!(repo.operation().is_none());
    }
}
