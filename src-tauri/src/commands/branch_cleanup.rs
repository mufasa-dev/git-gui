//! Limpeza de branches locais: encontra as que já foram integradas ou perderam o remoto,
//! apaga em lote e permite restaurar o que foi apagado.

use super::operation::{blocking, run_git};
use crate::utils::git_command;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CleanupBranch {
    pub name: String,
    pub sha: String,
    pub subject: String,
    /// Data do último commit (segundos desde 1970).
    pub date: i64,
    /// Todos os commits estão na branch base.
    pub merged: bool,
    /// O conteúdo está na base, mas como outros commits (squash ou rebase no PR).
    pub squashed: bool,
    /// Tinha uma branch remota, que foi apagada.
    pub gone: bool,
    /// Commits fora da base, do remoto e das tags: podem se perder se ela for apagada.
    pub unique_commits: usize,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CleanupList {
    /// Branch usada na comparação.
    pub base: String,
    pub branches: Vec<CleanupBranch>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct BranchRef {
    pub name: String,
    pub sha: String,
}

#[derive(Serialize, Debug)]
pub struct DeleteResult {
    pub name: String,
    pub sha: String,
    pub error: Option<String>,
}

fn git(repo_path: &str, args: &[&str]) -> Option<String> {
    // Só a saída padrão: um aviso em stderr não pode virar nome de branch.
    let output = git_command(repo_path).args(args).env("LANGUAGE", "en").output().ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn local_ref(name: &str) -> String {
    format!("refs/heads/{name}")
}

/// Branch principal: a padrão do remoto, senão um nome usual, senão a atual.
fn default_base(repo_path: &str, names: &[String]) -> Option<String> {
    let remote = git(repo_path, &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"])
        .and_then(|name| name.strip_prefix("refs/remotes/origin/").map(str::to_string));
    remote
        .into_iter()
        .chain(["main", "master", "develop"].map(str::to_string))
        .find(|name| names.contains(name))
        .or_else(|| git(repo_path, &["branch", "--show-current"]).filter(|name| !name.is_empty()))
}

/// O conteúdo da branch já está na base com outros hashes?
fn is_squashed(repo_path: &str, base: &str, branch: &str) -> bool {
    let equivalent = |commit: &str| {
        git(repo_path, &["cherry", base, commit])
            .is_some_and(|text| !text.is_empty() && text.lines().all(|line| line.starts_with('-')))
    };
    // PR com rebase: cada commit tem um equivalente na base.
    if equivalent(branch) {
        return true;
    }
    // PR com squash: simula a branch como um commit só e procura o equivalente.
    // O commit simulado não entra em nenhuma branch; o git o descarta depois.
    let Some(merge_base) = git(repo_path, &["merge-base", base, branch]) else { return false };
    let tree = format!("{branch}^{{tree}}");
    let Ok(output) = git_command(repo_path)
        .args(["commit-tree", &tree, "-p", &merge_base, "-m", "squash"])
        .envs([
            ("GIT_AUTHOR_NAME", "x"),
            ("GIT_AUTHOR_EMAIL", "x"),
            ("GIT_COMMITTER_NAME", "x"),
            ("GIT_COMMITTER_EMAIL", "x"),
        ])
        .output()
    else {
        return false;
    };
    output.status.success() && equivalent(String::from_utf8_lossy(&output.stdout).trim())
}

fn list_blocking(repo_path: &str, base: Option<String>) -> Result<CleanupList, String> {
    let format = "%(refname)%00%(objectname)%00%(committerdate:unix)%00%(upstream:track)%00%(worktreepath)%00%(contents:subject)";
    let text = git(repo_path, &["for-each-ref", &format!("--format={format}"), "refs/heads"])
        .ok_or("Não foi possível listar as branches")?;
    let rows: Vec<Vec<&str>> = text
        .lines()
        .map(|line| line.split('\0').collect::<Vec<_>>())
        .filter(|fields| fields.len() == 6)
        .collect();
    let name_of = |fields: &[&str]| fields[0].trim_start_matches("refs/heads/").to_string();
    let names: Vec<String> = rows.iter().map(|fields| name_of(fields)).collect();

    let base = base
        .filter(|name| names.contains(name))
        .or_else(|| default_base(repo_path, &names))
        .ok_or("Nenhuma branch para comparar")?;

    // A base local pode estar atrasada: o que já está na base remota também conta.
    let mut bases = vec![local_ref(&base)];
    let format_upstream = ["for-each-ref", "--format=%(upstream)", &local_ref(&base)].map(str::to_string);
    let upstream_args: Vec<&str> = format_upstream.iter().map(String::as_str).collect();
    if let Some(upstream) = git(repo_path, &upstream_args).filter(|name| !name.is_empty()) {
        if git(repo_path, &["rev-parse", "--verify", "--quiet", &upstream]).is_some() {
            bases.push(upstream);
        }
    }

    let mut merged = HashSet::new();
    for base in &bases {
        let args = ["for-each-ref", "--format=%(refname)", "--merged", base, "refs/heads"];
        merged.extend(git(repo_path, &args).unwrap_or_default().lines().map(str::to_string));
    }

    let mut branches = Vec::new();
    for fields in &rows {
        let name = name_of(fields);
        // A base e as branches abertas (aqui ou em outro worktree) nunca entram.
        if name == base || !fields[4].is_empty() {
            continue;
        }
        let gone = fields[3].contains("gone");
        let merged = merged.contains(fields[0]);
        let squashed = !merged && bases.iter().any(|base| is_squashed(repo_path, base, fields[0]));
        if !merged && !squashed && !gone {
            continue;
        }
        let unique_commits = if merged || squashed {
            0
        } else {
            // Outras branches locais não contam: elas podem ser apagadas na mesma leva.
            git(repo_path, &["rev-list", "--count", fields[0], "--not", &bases[0], "--remotes", "--tags"])
                .and_then(|count| count.parse().ok())
                .unwrap_or(0)
        };
        branches.push(CleanupBranch {
            name,
            sha: fields[1].to_string(),
            subject: fields[5].to_string(),
            date: fields[2].parse().unwrap_or(0),
            merged,
            squashed,
            gone,
            unique_commits,
        });
    }
    branches.sort_by_key(|branch| branch.date);
    Ok(CleanupList { base, branches })
}

/// `sha` é o que a tela mostrava: se a branch andou desde então, ela não é apagada.
fn delete_blocking(repo_path: &str, branches: Vec<BranchRef>) -> Vec<DeleteResult> {
    branches
        .into_iter()
        .map(|BranchRef { name, sha }| {
            let current = git(repo_path, &["rev-parse", "--verify", "--quiet", &local_ref(&name)]);
            let error = match current {
                None => Some("A branch não existe mais.".to_string()),
                Some(current) if current != sha => {
                    Some("A branch recebeu novos commits desde a verificação.".to_string())
                }
                _ => match run_git(repo_path, &["branch", "-D", "--", &name]) {
                    Ok((true, _)) => None,
                    Ok((false, text)) | Err(text) => Some(text),
                },
            };
            DeleteResult { name, sha, error }
        })
        .collect()
}

fn restore_blocking(repo_path: &str, branches: Vec<BranchRef>) -> Vec<DeleteResult> {
    branches
        .into_iter()
        .map(|BranchRef { name, sha }| {
            let error = match run_git(repo_path, &["branch", "--no-track", "--", &name, &sha]) {
                Ok((true, _)) => None,
                Ok((false, text)) | Err(text) => Some(text),
            };
            DeleteResult { name, sha, error }
        })
        .collect()
}

#[tauri::command]
pub async fn list_cleanup_branches(repo_path: String, base: Option<String>) -> Result<CleanupList, String> {
    blocking(move || list_blocking(&repo_path, base)).await
}

#[tauri::command]
pub async fn delete_branches(repo_path: String, branches: Vec<BranchRef>) -> Result<Vec<DeleteResult>, String> {
    blocking(move || Ok(delete_blocking(&repo_path, branches))).await
}

/// Recria branches apagadas a partir do commit em que estavam.
#[tauri::command]
pub async fn restore_branches(repo_path: String, branches: Vec<BranchRef>) -> Result<Vec<DeleteResult>, String> {
    blocking(move || Ok(restore_blocking(&repo_path, branches))).await
}

#[cfg(test)]
mod tests {
    use super::super::operation::tests::TestRepo;
    use super::*;

    fn branch(repo: &TestRepo, name: &str, files: &[&str]) {
        repo.git(&["checkout", "-q", "-b", name, "main"]);
        for file in files {
            repo.commit(file, &format!("{name}\n"), &format!("{name} {file}"));
        }
        repo.git(&["checkout", "-q", "main"]);
    }

    #[test]
    fn finds_merged_squashed_and_gone() {
        let remote = TestRepo::new();
        let repo = TestRepo::new();
        repo.git(&["remote", "add", "origin", remote.path()]);
        branch(&repo, "feat/merged", &["m.txt"]);
        branch(&repo, "squashed", &["s1.txt", "s2.txt"]);
        branch(&repo, "rebased", &["r1.txt", "r2.txt"]);
        branch(&repo, "gone", &["g1.txt", "g2.txt"]);
        branch(&repo, "ativa", &["x.txt"]);
        repo.git(&["push", "-q", "-u", "origin", "gone", "ativa"]);
        remote.git(&["branch", "-D", "gone"]);
        repo.git(&["fetch", "-q", "--prune", "origin"]);

        repo.git(&["merge", "-q", "--no-ff", "--no-edit", "feat/merged"]);
        repo.git(&["merge", "-q", "--squash", "squashed"]);
        repo.git(&["commit", "-q", "-m", "squash do PR"]);
        repo.git(&["cherry-pick", "rebased~1", "rebased"]);

        let list = list_blocking(repo.path(), None).unwrap();
        assert_eq!(list.base, "main");
        let find = |name: &str| list.branches.iter().find(|branch| branch.name == name);
        assert!(find("feat/merged").unwrap().merged);
        assert!(find("squashed").unwrap().squashed);
        assert!(find("rebased").unwrap().squashed);
        let gone = find("gone").unwrap();
        assert_eq!((gone.gone, gone.merged, gone.squashed, gone.unique_commits), (true, false, false, 2));
        assert!(find("ativa").is_none() && find("main").is_none());
        assert_eq!(list.branches.len(), 4);
    }

    #[test]
    fn current_branch_is_never_listed() {
        let repo = TestRepo::new();
        repo.git(&["checkout", "-q", "-b", "atual"]);
        assert!(list_blocking(repo.path(), None).unwrap().branches.is_empty());
    }

    #[test]
    fn deletes_and_restores() {
        let repo = TestRepo::new();
        branch(&repo, "a", &["1.txt"]);
        branch(&repo, "b", &["2.txt"]);
        let sha = |name: &str| repo.git(&["rev-parse", name]);
        let (a, b) = (sha("a"), sha("b"));
        let refs = vec![
            BranchRef { name: "a".into(), sha: a.clone() },
            // Desatualizada: precisa ser recusada.
            BranchRef { name: "b".into(), sha: a.clone() },
            BranchRef { name: "main".into(), sha: sha("main") },
        ];
        let results = delete_blocking(repo.path(), refs);
        assert_eq!(results.iter().map(|r| r.error.is_none()).collect::<Vec<_>>(), [true, false, false]);
        assert_eq!(sha("b"), b);
        let restored = restore_blocking(repo.path(), vec![BranchRef { name: "a".into(), sha: a.clone() }]);
        assert!(restored[0].error.is_none());
        assert_eq!(sha("a"), a);
    }
}
