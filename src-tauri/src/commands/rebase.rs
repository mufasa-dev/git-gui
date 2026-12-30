//! Rebase interativo: a tela monta o plano (ordem, juntar, renomear, descartar) e o git
//! executa com `rebase -i`, sem abrir editor.
//!
//! As mensagens novas entram por linhas `exec` com arquivos dentro do `.git`, e não por
//! `reword`/`squash`: esses pediriam um editor, e a mensagem se perderia se o rebase parasse
//! em conflito e fosse continuado depois (pela faixa de operação ou pelo terminal).

use super::operation::{blocking, outcome, read_operation, run_git, OperationResult};
use crate::utils::git_command;
use git2::Repository;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

const MAX_COMMITS: usize = 200;
const FILES_DIR: &str = "devbrook-rebase";

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RebaseCommit {
    pub hash: String,
    pub author: String,
    pub date: String,
    pub message: String,
    /// Já está em alguma branch remota.
    pub published: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RebasePlan {
    pub branch: String,
    pub head: String,
    /// Commit que fica como base; `None` quando o plano inclui o primeiro commit.
    pub base: Option<String>,
    /// Do mais antigo para o mais novo.
    pub commits: Vec<RebaseCommit>,
    /// Há alterações em arquivos rastreados: o git não deixa começar.
    pub dirty: bool,
}

#[derive(Deserialize, Debug, Clone)]
pub struct RebaseStep {
    pub hash: String,
    /// "pick", "fixup" (junta ao anterior) ou "drop".
    pub action: String,
    /// Nova mensagem do commit (só em "pick"; já considera os que foram juntados a ele).
    pub message: Option<String>,
}

fn git(repo_path: &str, args: &[&str]) -> Result<String, String> {
    let output = git_command(repo_path).args(args).output().map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim_end().to_string())
}

fn is_dirty(repo_path: &str) -> Result<bool, String> {
    Ok(!git(repo_path, &["status", "--porcelain", "--untracked-files=no"])?.is_empty())
}

/// Plano com `from` (o commit mais antigo a editar) até o HEAD.
fn plan_blocking(repo_path: &str, from: &str) -> Result<RebasePlan, String> {
    if from.is_empty() || !from.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Commit inválido".to_string());
    }
    if let Some(info) = read_operation(repo_path)? {
        return Err(format!("Já existe um {} em andamento. Conclua ou aborte antes de começar um rebase.", info.kind));
    }
    let branch = git(repo_path, &["branch", "--show-current"])?;
    if branch.is_empty() {
        return Err("Entre em uma branch antes de fazer o rebase.".to_string());
    }
    if !run_git(repo_path, &["merge-base", "--is-ancestor", from, "HEAD"])?.0 {
        return Err("Este commit não faz parte da branch atual.".to_string());
    }
    let head = git(repo_path, &["rev-parse", "HEAD"])?;
    let base = git(repo_path, &["rev-parse", "--verify", "--quiet", &format!("{from}^")]).ok();
    let range = base.as_ref().map(|base| format!("{base}..HEAD")).unwrap_or_else(|| "HEAD".to_string());

    // Um rebase comum desmancharia os merges sem avisar.
    let merges = git(repo_path, &["rev-list", "--count", "--merges", &range])?;
    if merges != "0" {
        return Err("Há commits de merge neste intervalo. Escolha um commit mais recente que o último merge.".to_string());
    }
    let count: usize = git(repo_path, &["rev-list", "--count", &range])?.parse().unwrap_or(0);
    if count > MAX_COMMITS {
        return Err(format!("São {count} commits. Escolha um intervalo de até {MAX_COMMITS}."));
    }

    let unpublished: HashSet<String> = git(repo_path, &["rev-list", &range, "--not", "--remotes"])?
        .lines()
        .map(str::to_string)
        .collect();
    let log = git(repo_path, &["log", "--topo-order", "--reverse", "-z", "--format=%H%n%an%n%cI%n%B", &range])?;
    let commits = log
        .split('\0')
        .filter_map(|entry| {
            let mut parts = entry.splitn(4, '\n');
            let hash = parts.next()?.trim().to_string();
            (!hash.is_empty()).then(|| RebaseCommit {
                published: !unpublished.contains(&hash),
                author: parts.next().unwrap_or_default().to_string(),
                date: parts.next().unwrap_or_default().to_string(),
                message: parts.next().unwrap_or_default().trim().to_string(),
                hash,
            })
        })
        .collect();

    Ok(RebasePlan { branch, head, base, commits, dirty: is_dirty(repo_path)? })
}

fn files_dir(repo_path: &str) -> Result<PathBuf, String> {
    // `path()` é o git-dir do próprio worktree, onde também fica o estado do rebase.
    let repo = Repository::open(repo_path).map_err(|e| e.to_string())?;
    Ok(repo.path().join(FILES_DIR))
}

/// Caminho entre aspas para o `sh` (que o git usa também no Windows).
fn shell_path(path: &Path) -> String {
    format!("'{}'", path.to_string_lossy().replace('\\', "/").replace('\'', "'\\''"))
}

fn build_todo(steps: &[RebaseStep], dir: &Path) -> Result<String, String> {
    let head_file = shell_path(&dir.join("head"));
    let mut todo = String::new();
    // Linha que troca a mensagem do commit atual; só pode vir depois dos `fixup` dele.
    let mut pending: Option<String> = None;
    for (index, step) in steps.iter().enumerate() {
        match step.action.as_str() {
            "drop" => todo.push_str(&format!("drop {}\n", step.hash)),
            "fixup" => todo.push_str(&format!("fixup {}\n", step.hash)),
            "pick" => {
                todo.extend(pending.take());
                if let Some(message) = step.message.as_ref().map(|text| text.trim()).filter(|text| !text.is_empty()) {
                    let file = dir.join(format!("{index}.txt"));
                    std::fs::write(&file, format!("{message}\n")).map_err(|e| e.to_string())?;
                    // Se o commit for pulado num conflito, o HEAD não muda e nada é renomeado:
                    // sem essa conferência, a mensagem iria parar no commit anterior.
                    todo.push_str(&format!("exec git rev-parse HEAD > {head_file}\n"));
                    pending = Some(format!(
                        "exec test \"$(git rev-parse HEAD)\" = \"$(cat {head_file})\" || git commit --amend --quiet --no-verify --allow-empty --file={}\n",
                        shell_path(&file)
                    ));
                }
                todo.push_str(&format!("pick {}\n", step.hash));
            }
            _ => return Err("Ação de rebase inválida".to_string()),
        }
    }
    todo.extend(pending);
    Ok(todo)
}

fn start_blocking(repo_path: &str, from: &str, head: &str, steps: Vec<RebaseStep>) -> Result<OperationResult, String> {
    let plan = plan_blocking(repo_path, from)?;
    if plan.head != head {
        return Err("A branch mudou desde que o plano foi aberto. Abra o rebase de novo.".to_string());
    }
    if plan.dirty {
        return Err("Há alterações locais. Faça commit ou guarde no stash antes do rebase.".to_string());
    }
    let mut expected: Vec<&str> = plan.commits.iter().map(|commit| commit.hash.as_str()).collect();
    let mut received: Vec<&str> = steps.iter().map(|step| step.hash.as_str()).collect();
    expected.sort_unstable();
    received.sort_unstable();
    if expected != received {
        return Err("O plano não corresponde aos commits da branch.".to_string());
    }
    match steps.iter().find(|step| step.action != "drop") {
        Some(step) if step.action == "pick" => {}
        Some(_) => return Err("O commit mais antigo não tem outro abaixo para se juntar.".to_string()),
        None => return Err("O plano descarta todos os commits.".to_string()),
    }

    let dir = files_dir(repo_path)?;
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let todo = dir.join("todo");
    std::fs::write(&todo, build_todo(&steps, &dir)?).map_err(|e| e.to_string())?;

    let output = git_command(repo_path)
        .args([
            // Opções do usuário que mudariam o plano montado na tela.
            "-c", "rebase.autoSquash=false",
            "-c", "rebase.updateRefs=false",
            "-c", "rebase.missingCommitsCheck=ignore",
            "rebase", "-i", "--empty=drop", "--reschedule-failed-exec",
            plan.base.as_deref().unwrap_or("--root"),
        ])
        .env("GIT_SEQUENCE_EDITOR", format!("cp {}", shell_path(&todo)))
        .env("GIT_EDITOR", "true")
        .env("LANGUAGE", "en")
        .output()
        .map_err(|e| e.to_string())?;
    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    let result = outcome(repo_path, (output.status.success(), text.trim().to_string()));
    if read_operation(repo_path)?.is_none() {
        let _ = std::fs::remove_dir_all(&dir);
    }
    result
}

/// Antes de um `rebase --skip`: se o commit pulado tinha outros para juntar a ele, o
/// primeiro deles vira um commit próprio, senão seria juntado ao commit anterior.
pub(crate) fn prepare_skip(repo_path: &str) -> Result<(), String> {
    let repo = Repository::open(repo_path).map_err(|e| e.to_string())?;
    let dir = repo.path().join("rebase-merge");
    let (Ok(done), Ok(todo)) = (
        std::fs::read_to_string(dir.join("done")),
        std::fs::read_to_string(dir.join("git-rebase-todo")),
    ) else {
        return Ok(());
    };
    let skipped = done.lines().rev().find(|line| !line.trim().is_empty()).unwrap_or_default();
    if !matches!(skipped.split_whitespace().next(), Some("pick" | "p" | "reword" | "r" | "edit" | "e")) {
        return Ok(());
    }
    let mut lines: Vec<String> = todo.lines().map(str::to_string).collect();
    let next = lines.iter_mut().find(|line| {
        let line = line.trim();
        !line.is_empty() && !line.starts_with('#') && !line.starts_with("drop ") && !line.starts_with("d ")
    });
    if let Some(line) = next {
        for command in ["fixup ", "f ", "squash ", "s "] {
            if let Some(rest) = line.strip_prefix(command) {
                // `fixup -C <commit>` usa a mensagem do commit: como pick, basta o hash.
                let rest = rest.trim_start_matches("-C ").trim_start_matches("-c ");
                *line = format!("pick {rest}");
                break;
            }
        }
    }
    std::fs::write(dir.join("git-rebase-todo"), format!("{}\n", lines.join("\n"))).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_rebase_plan(repo_path: String, from: String) -> Result<RebasePlan, String> {
    blocking(move || plan_blocking(&repo_path, &from)).await
}

/// `steps` vai do mais antigo para o mais novo e precisa conter todos os commits do plano.
#[tauri::command]
pub async fn start_interactive_rebase(
    repo_path: String,
    from: String,
    head: String,
    steps: Vec<RebaseStep>,
) -> Result<OperationResult, String> {
    blocking(move || start_blocking(&repo_path, &from, &head, steps)).await
}

#[cfg(test)]
mod tests {
    use super::super::operation::tests::TestRepo;
    use super::super::operation::{continue_blocking, skip_blocking};
    use super::*;

    fn step(hash: &str, action: &str, message: Option<&str>) -> RebaseStep {
        RebaseStep { hash: hash.into(), action: action.into(), message: message.map(str::to_string) }
    }
    fn subjects(repo: &TestRepo) -> Vec<String> {
        repo.git(&["log", "--reverse", "--format=%s"]).lines().map(str::to_string).collect()
    }
    /// Commits em arquivos separados: qualquer ordem funciona sem conflito.
    fn independent() -> (TestRepo, Vec<String>) {
        let repo = TestRepo::new();
        let hashes = ["c1", "c2", "c3", "c4"].map(|name| repo.commit(&format!("{name}.txt"), name, name)).to_vec();
        (repo, hashes)
    }
    /// Commits em sequência na mesma linha: descartar ou reordenar conflita.
    fn dependent() -> (TestRepo, Vec<String>) {
        let repo = TestRepo::new();
        let hashes = ["d1", "d2", "d3", "d4"].map(|name| repo.commit("a.txt", &format!("{name}\n"), name)).to_vec();
        (repo, hashes)
    }

    #[test]
    fn plan_lists_commits_oldest_first() {
        let remote = TestRepo::new();
        let (repo, c) = independent();
        repo.git(&["remote", "add", "origin", remote.path()]);
        repo.git(&["push", "-q", "origin", &format!("{}:refs/heads/x", c[1])]);
        let plan = plan_blocking(repo.path(), &c[0]).unwrap();
        assert_eq!(plan.commits.iter().map(|commit| commit.message.as_str()).collect::<Vec<_>>(), ["c1", "c2", "c3", "c4"]);
        assert_eq!(plan.commits.iter().map(|commit| commit.published).collect::<Vec<_>>(), [true, true, false, false]);
        assert_eq!((plan.branch.as_str(), plan.dirty), ("main", false));
    }

    #[test]
    fn reorders_squashes_renames_and_drops() {
        let (repo, c) = independent();
        let steps = vec![
            step(&c[2], "pick", Some("três e um\n\n# corpo com 'aspas' e \"$HOME\"")),
            step(&c[0], "fixup", None),
            step(&c[1], "drop", None),
            step(&c[3], "pick", Some("quatro")),
        ];
        assert_eq!(start_blocking(repo.path(), &c[0], &c[3], steps).unwrap().status, "done");
        assert_eq!(subjects(&repo), ["base", "três e um", "quatro"]);
        assert_eq!(repo.git(&["log", "-1", "--format=%b", "HEAD~1"]), "# corpo com 'aspas' e \"$HOME\"");
        assert!(repo.0.join("c1.txt").exists() && !repo.0.join("c2.txt").exists());
        assert!(!repo.0.join(".git").join(FILES_DIR).exists());
        assert_eq!(repo.git(&["branch", "--show-current"]), "main");
    }

    #[test]
    fn works_from_first_commit() {
        let (repo, c) = independent();
        let root = repo.git(&["rev-list", "--max-parents=0", "HEAD"]);
        let steps = vec![
            step(&root, "pick", Some("início")),
            step(&c[0], "fixup", None),
            step(&c[1], "pick", None),
            step(&c[3], "pick", None),
            step(&c[2], "pick", None),
        ];
        assert_eq!(start_blocking(repo.path(), &root, &c[3], steps).unwrap().status, "done");
        assert_eq!(subjects(&repo), ["início", "c2", "c4", "c3"]);
    }

    #[test]
    fn message_survives_conflict_and_progress_ignores_exec() {
        let (repo, d) = dependent();
        let steps = vec![
            step(&d[0], "drop", None),
            step(&d[1], "pick", Some("dois novo")),
            step(&d[2], "pick", Some("três novo")),
            step(&d[3], "pick", None),
        ];
        assert_eq!(start_blocking(repo.path(), &d[0], &d[3], steps).unwrap().status, "conflict");
        let info = read_operation(repo.path()).unwrap().unwrap();
        assert_eq!((info.step, info.total), (Some(2), Some(4)));
        repo.resolve("a.txt", "d2\n");
        assert_eq!(continue_blocking(repo.path(), "rebase", None).unwrap().status, "done");
        assert_eq!(subjects(&repo), ["base", "dois novo", "três novo", "d4"]);
        assert_eq!(repo.read("a.txt"), "d4\n");
    }

    #[test]
    fn skipping_does_not_rename_previous_commit() {
        let (repo, d) = dependent();
        let steps = vec![
            step(&d[0], "drop", None),
            step(&d[1], "pick", Some("não pode aparecer")),
            step(&d[2], "pick", None),
            step(&d[3], "pick", None),
        ];
        assert_eq!(start_blocking(repo.path(), &d[0], &d[3], steps).unwrap().status, "conflict");
        assert_eq!(skip_blocking(repo.path(), "rebase").unwrap().status, "conflict");
        repo.resolve("a.txt", "d3\n");
        assert_eq!(continue_blocking(repo.path(), "rebase", None).unwrap().status, "done");
        assert_eq!(subjects(&repo), ["base", "d3", "d4"]);
    }

    #[test]
    fn skipping_target_of_fixup_keeps_previous_commit_intact() {
        let (repo, d) = dependent();
        let steps = vec![
            step(&d[0], "drop", None),
            step(&d[1], "pick", Some("grupo")),
            step(&d[2], "fixup", None),
            step(&d[3], "pick", None),
        ];
        start_blocking(repo.path(), &d[0], &d[3], steps).unwrap();
        assert_eq!(skip_blocking(repo.path(), "rebase").unwrap().status, "conflict");
        repo.resolve("a.txt", "d3\n");
        assert_eq!(continue_blocking(repo.path(), "rebase", None).unwrap().status, "done");
        assert_eq!(subjects(&repo), ["base", "grupo", "d4"]);
        assert_eq!(repo.git(&["show", "HEAD~2:a.txt"]), "base");
    }

    #[test]
    fn refuses_unsafe_plans() {
        let (repo, c) = independent();
        let picks = || c.iter().map(|hash| step(hash, "pick", None)).collect::<Vec<_>>();
        let start = |head: &str, steps| start_blocking(repo.path(), &c[0], head, steps);
        assert!(start(&c[2], picks()).is_err());
        assert!(start(&c[3], picks()[1..].to_vec()).is_err());
        assert!(start(&c[3], c.iter().map(|hash| step(hash, "drop", None)).collect()).is_err());
        let mut fixup_first = picks();
        fixup_first[0].action = "fixup".into();
        assert!(start(&c[3], fixup_first).is_err());
        repo.write("c1.txt", "mudou");
        assert!(plan_blocking(repo.path(), &c[0]).unwrap().dirty);
        assert!(start(&c[3], picks()).is_err());
        assert_eq!(repo.read("c1.txt"), "mudou");
    }

    #[test]
    fn refuses_range_with_merge() {
        let repo = TestRepo::new();
        repo.git(&["checkout", "-q", "-b", "feature"]);
        let first = repo.commit("b.txt", "b", "b");
        repo.git(&["checkout", "-q", "main"]);
        repo.git(&["merge", "-q", "--no-ff", "--no-edit", "feature"]);
        let last = repo.commit("c.txt", "c", "c");
        assert!(plan_blocking(repo.path(), &first).is_err());
        assert_eq!(plan_blocking(repo.path(), &last).unwrap().commits.len(), 1);
    }
}
