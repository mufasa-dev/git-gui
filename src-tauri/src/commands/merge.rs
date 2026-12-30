use super::operation::{
    blocking, clear_squash_message, outcome, pending_squash_message, read_operation, run_git, OperationResult,
};
use crate::utils::git_command;
use serde::Serialize;
use std::io::Write;

/// Commits que o merge traria, do mais novo para o mais antigo.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MergePreview {
    pub subjects: Vec<String>,
    /// O destino não andou: o merge padrão só avança a branch, sem criar commit.
    pub fast_forward: bool,
}

fn merge_preview(repo_path: &str, from: &str, to: &str) -> Result<MergePreview, String> {
    let (from, to) = (format!("refs/heads/{from}"), format!("refs/heads/{to}"));
    let (success, text) = run_git(repo_path, &["log", "--no-merges", "--format=%s", &format!("{to}..{from}")])?;
    if !success {
        return Err(text);
    }
    Ok(MergePreview {
        subjects: text.lines().map(str::to_string).collect(),
        fast_forward: run_git(repo_path, &["merge-base", "--is-ancestor", &to, &from])?.0,
    })
}

/// `mode`: "default" (avança a branch quando dá), "no-ff" (sempre cria o commit de merge)
/// ou "squash" (junta tudo num commit só). `message` vale para os dois últimos.
/// Conflito não é erro: volta como status "conflict".
fn merge_blocking(
    repo_path: &str,
    from: &str,
    to: &str,
    mode: &str,
    message: Option<String>,
) -> Result<OperationResult, String> {
    if let Some(info) = read_operation(repo_path)? {
        return Err(format!("Já existe um {} em andamento. Conclua ou aborte antes de mesclar.", info.kind));
    }
    let message = message.map(|text| text.trim().to_string()).filter(|text| !text.is_empty());
    if mode == "squash" {
        // O commit do squash levaria junto o que já estava preparado.
        if !run_git(repo_path, &["diff", "--cached", "--quiet"])?.0 {
            return Err("Há alterações preparadas. Faça commit ou guarde no stash antes de usar squash.".to_string());
        }
        if message.is_none() {
            return Err("Informe a mensagem do commit.".to_string());
        }
    }

    // Primeiro: garantir que estamos na branch destino
    let (success, text) = run_git(repo_path, &["checkout", to])?;
    if !success {
        return Err(text);
    }

    let before = run_git(repo_path, &["rev-parse", "HEAD"])?.1;
    let mut args = vec!["merge"];
    match mode {
        "default" => args.push("--no-edit"),
        "no-ff" => {
            args.extend(["--no-ff", "--no-edit"]);
            if let Some(message) = &message {
                args.extend(["-m", message.as_str()]);
            }
        }
        // `--no-ff` na configuração do usuário é incompatível com `--squash`.
        "squash" => args.extend(["--ff", "--squash"]),
        _ => return Err("Modo de merge inválido".to_string()),
    }
    args.push(from);
    let result = run_git(repo_path, &args)?;

    if mode == "squash" {
        let message = message.unwrap_or_default();
        let git_dir = git2::Repository::open(repo_path).map_err(|e| e.to_string())?.path().to_path_buf();
        if !result.0 {
            // Com conflito, a mensagem escolhida fica guardada para quando for concluído.
            let saved = std::fs::write(git_dir.join("SQUASH_MSG"), format!("{message}\n"));
            if let Some(info) = read_operation(repo_path)? {
                saved.map_err(|e| e.to_string())?;
                return Ok(OperationResult::new("conflict", info.conflicted_files));
            }
            clear_squash_message(repo_path);
            return Err(result.1);
        }
        if run_git(repo_path, &["diff", "--cached", "--quiet"])?.0 {
            clear_squash_message(repo_path);
            return Ok(OperationResult::new("up-to-date", vec![]));
        }
        std::fs::write(git_dir.join("SQUASH_MSG"), format!("{message}\n")).map_err(|e| e.to_string())?;
        // Se um hook recusar, o squash continua pendente e aparece na faixa de operação.
        let result = run_git(repo_path, &["commit", "-m", &message])?;
        return if result.0 { Ok(OperationResult::new("done", vec![])) } else { Err(result.1) };
    }

    let result = outcome(repo_path, result)?;
    if result.status == "done" && run_git(repo_path, &["rev-parse", "HEAD"])?.1 == before {
        return Ok(OperationResult::new("up-to-date", vec![]));
    }
    Ok(result)
}

#[tauri::command]
pub async fn get_merge_preview(repo_path: String, from_branch: String, to_branch: String) -> Result<MergePreview, String> {
    blocking(move || merge_preview(&repo_path, &from_branch, &to_branch)).await
}

#[tauri::command]
pub async fn merge_branch(
    repo_path: String,
    from_branch: String,
    to_branch: String,
    mode: Option<String>,
    message: Option<String>,
) -> Result<OperationResult, String> {
    let mode = mode.unwrap_or_else(|| "default".to_string());
    blocking(move || merge_blocking(&repo_path, &from_branch, &to_branch, &mode, message)).await
}

/// Mensagem preparada pelo git para concluir um merge/cherry-pick/revert com conflito
/// (`.git/MERGE_MSG`), sem as linhas de comentário. Lê só arquivos, sem chamar o git.
#[tauri::command]
pub fn get_merge_message(repo_path: String) -> Result<Option<String>, String> {
    let repo = match git2::Repository::open(&repo_path) {
        Ok(repo) => repo,
        Err(_) => return Ok(None),
    };
    let git_dir = repo.path();

    let in_progress = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"]
        .iter()
        .any(|name| git_dir.join(name).is_file());
    if !in_progress {
        return Ok(pending_squash_message(&repo_path));
    }

    let raw = match std::fs::read_to_string(git_dir.join("MERGE_MSG")) {
        Ok(content) => content,
        Err(_) => return Ok(None),
    };

    let message = raw
        .lines()
        .filter(|line| !line.starts_with('#'))
        .collect::<Vec<_>>()
        .join("\n");
    let message = message.trim();

    Ok(if message.is_empty() { None } else { Some(message.to_string()) })
}

#[tauri::command]
pub async fn save_file(path: String, content: String) -> Result<(), String> {
    let mut file = std::fs::File::create(&path).map_err(|e| e.to_string())?;

    file.write_all(content.as_bytes())
        .map_err(|e| e.to_string())?;

    Ok(())
}

const WORKTREE_EDIT_MAX_BYTES: u64 = 5 * 1024 * 1024;

pub(crate) fn resolve_worktree_path(repo_path: &str, file: &str) -> Result<std::path::PathBuf, String> {
    let repo = std::fs::canonicalize(repo_path)
        .map_err(|e| format!("Repositório inválido: {}", e))?;
    let relative = std::path::Path::new(file);
    if relative.is_absolute()
        || relative
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("Caminho de arquivo inválido".to_string());
    }

    let full = repo.join(relative);
    let parent = full
        .parent()
        .ok_or_else(|| "Caminho de arquivo inválido".to_string())?;
    let parent = std::fs::canonicalize(parent).map_err(|e| e.to_string())?;
    if !parent.starts_with(&repo) {
        return Err("O arquivo está fora do repositório".to_string());
    }
    Ok(full)
}

#[tauri::command]
pub fn read_worktree_file(repo_path: String, file: String) -> Result<String, String> {
    let full = resolve_worktree_path(&repo_path, &file)?;
    let metadata = std::fs::metadata(&full).map_err(|e| e.to_string())?;
    if metadata.len() > WORKTREE_EDIT_MAX_BYTES {
        return Err("Arquivo grande demais para editar aqui. Abra no VS Code.".to_string());
    }

    let bytes = std::fs::read(&full).map_err(|e| e.to_string())?;
    if bytes.iter().take(8 * 1024).any(|b| *b == 0) {
        return Err("Arquivo binário não pode ser editado aqui.".to_string());
    }

    String::from_utf8(bytes)
        .map_err(|_| "O arquivo não está em UTF-8 e não pode ser editado aqui.".to_string())
}

#[tauri::command]
pub fn save_worktree_file(repo_path: String, file: String, content: String) -> Result<(), String> {
    let full = resolve_worktree_path(&repo_path, &file)?;
    std::fs::write(&full, content.as_bytes()).map_err(|e| e.to_string())
}

/// Resultado de um cherry-pick: `applied` (commit criado ou mudanças aplicadas
/// com --no-commit), `conflict` (parou com conflitos para resolver em Alterações)
/// ou `empty` (as mudanças já existiam na branch; nada foi aplicado).
#[derive(serde::Serialize)]
pub struct CherryPickResult {
    pub status: String,
    pub output: String,
    pub conflicted_files: Vec<String>,
}

fn cherry_pick_in_progress(repo_path: &str) -> bool {
    git2::Repository::open(repo_path)
        .map(|repo| {
            matches!(
                repo.state(),
                git2::RepositoryState::CherryPick | git2::RepositoryState::CherryPickSequence
            )
        })
        .unwrap_or(false)
}

fn conflicted_files(repo_path: &str) -> Vec<String> {
    git_command(repo_path)
        .args(["diff", "--name-only", "--diff-filter=U"])
        .output()
        .map(|out| {
            String::from_utf8_lossy(&out.stdout)
                .lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

/// Aplica o commit `hash` na branch atual.
/// - `record_origin`: adiciona "(cherry picked from commit ...)" na mensagem (-x).
/// - `no_commit`: só aplica as mudanças no working tree/index (--no-commit).
/// - `mainline`: obrigatório para commits de merge (qual pai é a linha principal, -m).
#[tauri::command]
pub async fn cherry_pick(
    repo_path: String,
    hash: String,
    record_origin: bool,
    no_commit: bool,
    mainline: Option<u32>,
) -> Result<CherryPickResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if cherry_pick_in_progress(&repo_path) {
            return Err("Já existe um cherry-pick em andamento. Conclua ou aborte antes de iniciar outro.".to_string());
        }

        let mut command = git_command(&repo_path);
        command.arg("cherry-pick");
        if record_origin && !no_commit {
            command.arg("-x");
        }
        if no_commit {
            command.arg("--no-commit");
        }
        if let Some(parent) = mainline {
            command.args(["-m", &parent.to_string()]);
        }
        command.arg(&hash);

        let output = command.output().map_err(|e| e.to_string())?;
        let stdout = String::from_utf8_lossy(&output.stdout).to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        let combined = format!("{}{}", stdout, stderr).trim().to_string();

        if output.status.success() {
            return Ok(CherryPickResult { status: "applied".into(), output: combined, conflicted_files: vec![] });
        }

        let lower = combined.to_lowercase();
        // Mudanças já presentes na branch: o git para com um cherry-pick "vazio".
        if lower.contains("is now empty") || lower.contains("nothing to commit") {
            if cherry_pick_in_progress(&repo_path) {
                let _ = git_command(&repo_path).args(["cherry-pick", "--abort"]).output();
            }
            return Ok(CherryPickResult { status: "empty".into(), output: combined, conflicted_files: vec![] });
        }

        let files = conflicted_files(&repo_path);
        if !files.is_empty() || (cherry_pick_in_progress(&repo_path) && lower.contains("conflict")) {
            return Ok(CherryPickResult { status: "conflict".into(), output: combined, conflicted_files: files });
        }

        // Falhou sem deixar nada pela metade (ex.: alterações locais seriam sobrescritas).
        if cherry_pick_in_progress(&repo_path) {
            let _ = git_command(&repo_path).args(["cherry-pick", "--abort"]).output();
        }
        Err(if combined.is_empty() { "Falha ao executar o cherry-pick".to_string() } else { combined })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Desfaz um cherry-pick que parou com conflito (`git cherry-pick --abort`).
#[tauri::command]
pub async fn cherry_pick_abort(repo_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let output = git_command(&repo_path)
            .args(["cherry-pick", "--abort"])
            .output()
            .map_err(|e| e.to_string())?;
        if output.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output.stderr).to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::super::operation::tests::TestRepo;
    use super::*;

    /// `feature` com dois commits à frente da `main`, sem conflito.
    fn ahead() -> TestRepo {
        let repo = TestRepo::new();
        repo.git(&["checkout", "-q", "-b", "feature"]);
        repo.commit("b.txt", "1\n", "b1");
        repo.commit("b.txt", "2\n", "b2");
        repo.git(&["checkout", "-q", "main"]);
        repo
    }
    fn parents(repo: &TestRepo) -> usize {
        repo.git(&["log", "-1", "--format=%P"]).split_whitespace().count()
    }
    fn merge(repo: &TestRepo, mode: &str, message: Option<&str>) -> Result<OperationResult, String> {
        merge_blocking(repo.path(), "feature", "main", mode, message.map(str::to_string))
    }

    #[test]
    fn default_fast_forwards_and_reports_up_to_date() {
        let repo = ahead();
        let preview = merge_preview(repo.path(), "feature", "main").unwrap();
        assert_eq!(preview.subjects, ["b2", "b1"]);
        assert!(preview.fast_forward);
        assert_eq!(merge(&repo, "default", None).unwrap().status, "done");
        assert_eq!(parents(&repo), 1);
        assert_eq!(merge(&repo, "default", None).unwrap().status, "up-to-date");
    }

    #[test]
    fn no_ff_always_creates_merge_commit() {
        let repo = ahead();
        assert_eq!(merge(&repo, "no-ff", Some("junta b")).unwrap().status, "done");
        assert_eq!((parents(&repo), repo.subject().as_str()), (2, "junta b"));
        let repo = ahead();
        merge(&repo, "no-ff", None).unwrap();
        assert_eq!(repo.subject(), "Merge branch 'feature'");
    }

    #[test]
    fn squash_creates_single_commit() {
        let repo = ahead();
        repo.git(&["config", "merge.ff", "false"]);
        assert!(merge(&repo, "squash", None).is_err());
        assert_eq!(merge(&repo, "squash", Some("tudo\n\n# item\ncorpo")).unwrap().status, "done");
        assert_eq!(repo.git(&["log", "--format=%s"]), "tudo\nbase");
        assert!(read_operation(repo.path()).unwrap().is_none());
        assert_eq!(merge(&repo, "squash", Some("x")).unwrap().status, "up-to-date");
        assert!(!repo.0.join(".git/SQUASH_MSG").exists());
    }

    #[test]
    fn squash_refuses_staged_changes() {
        let repo = ahead();
        repo.resolve("c.txt", "meu\n");
        assert!(merge(&repo, "squash", Some("x")).is_err());
        assert_eq!(repo.git(&["diff", "--cached", "--name-only"]), "c.txt");
    }

    #[test]
    fn squash_conflict_can_continue_or_abort() {
        let repo = TestRepo::new();
        repo.diverged();
        let result = merge(&repo, "squash", Some("minha msg")).unwrap();
        assert_eq!((result.status.as_str(), result.conflicted_files.len()), ("conflict", 1));
        let info = read_operation(repo.path()).unwrap().unwrap();
        assert_eq!((info.kind.as_str(), info.message.as_deref()), ("squash", Some("minha msg")));
        assert_eq!(get_merge_message(repo.path().to_string()).unwrap().as_deref(), Some("minha msg"));
        assert!(merge(&repo, "default", None).is_err());

        use super::super::operation::{abort_blocking, continue_blocking};
        abort_blocking(repo.path(), "squash").unwrap();
        assert_eq!(repo.read("a.txt"), "main\n");
        assert_eq!(repo.git(&["status", "--porcelain"]), "");
        assert!(read_operation(repo.path()).unwrap().is_none());

        merge(&repo, "squash", Some("minha msg")).unwrap();
        repo.resolve("a.txt", "ok\n");
        assert_eq!(continue_blocking(repo.path(), "squash", None).unwrap().status, "done");
        assert_eq!((parents(&repo), repo.subject().as_str()), (1, "minha msg"));
        assert!(read_operation(repo.path()).unwrap().is_none());
    }

    #[test]
    fn merge_conflict_is_not_an_error() {
        let repo = TestRepo::new();
        repo.diverged();
        assert_eq!(merge(&repo, "no-ff", Some("m")).unwrap().status, "conflict");
        assert_eq!(read_operation(repo.path()).unwrap().unwrap().message.as_deref(), Some("m"));
    }
}
