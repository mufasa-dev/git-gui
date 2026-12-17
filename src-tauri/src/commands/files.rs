//! Operações de arquivo na cópia local (menu de contexto da lista de arquivos):
//! copiar/colar e excluir (para a lixeira do sistema).

use std::fs;
use std::path::{Component, Path, PathBuf};

/// Caminho relativo seguro dentro do repositório (sem `..`, absoluto ou `.git`).
fn safe_relative(path: &str) -> Result<PathBuf, String> {
    let normalized = path.replace('\\', "/");
    let trimmed = normalized.trim_matches('/');
    let relative = Path::new(trimmed);
    if relative.is_absolute() {
        return Err("Caminho inválido".to_string());
    }
    for component in relative.components() {
        match component {
            Component::Normal(name) => {
                if name.to_string_lossy().eq_ignore_ascii_case(".git") {
                    return Err("A pasta .git não pode ser alterada".to_string());
                }
            }
            Component::CurDir => {}
            _ => return Err("Caminho inválido".to_string()),
        }
    }
    Ok(relative.to_path_buf())
}

fn repo_root(repo_path: &str) -> Result<PathBuf, String> {
    fs::canonicalize(repo_path).map_err(|e| format!("Repositório inválido: {e}"))
}

/// Resolve um caminho existente e garante que ele está dentro do repositório.
fn resolve_existing(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let rel = safe_relative(relative)?;
    let full = root.join(&rel);
    let canonical = fs::canonicalize(&full).map_err(|_| format!("Não encontrado: {relative}"))?;
    if !canonical.starts_with(root) {
        return Err("O caminho está fora do repositório".to_string());
    }
    Ok(full)
}

/// "nome.ext" -> "nome - copy.ext", "nome - copy 2.ext"... até achar um livre.
fn free_name(dir: &Path, name: &str, suffix: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    // Arquivos ocultos (".env") e sem extensão não têm "stem".
    let (stem, ext) = match name.rfind('.') {
        Some(pos) if pos > 0 => (&name[..pos], &name[pos..]),
        _ => (name, ""),
    };
    let mut n = 1;
    loop {
        let candidate = if n == 1 {
            format!("{stem} - {suffix}{ext}")
        } else {
            format!("{stem} - {suffix} {n}{ext}")
        };
        let path = dir.join(candidate);
        if !path.exists() {
            return path;
        }
        n += 1;
    }
}

fn copy_recursive(source: &Path, target: &Path) -> Result<(), String> {
    let metadata = fs::symlink_metadata(source).map_err(|e| e.to_string())?;
    if metadata.is_dir() {
        fs::create_dir_all(target).map_err(|e| e.to_string())?;
        for entry in fs::read_dir(source).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            copy_recursive(&entry.path(), &target.join(entry.file_name()))?;
        }
        Ok(())
    } else if metadata.file_type().is_symlink() {
        // Link para pasta é ignorado (evita laços); link para arquivo vira cópia do conteúdo.
        match fs::metadata(source) {
            Ok(real) if real.is_file() => fs::copy(source, target).map(|_| ()).map_err(|e| e.to_string()),
            _ => Ok(()),
        }
    } else {
        fs::copy(source, target).map(|_| ()).map_err(|e| e.to_string())
    }
}

fn to_relative(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

/// Cola (copia) arquivos e pastas dentro de `target_dir` ("" = raiz do repositório).
/// Retorna os caminhos criados, relativos ao repositório.
#[tauri::command]
pub async fn copy_worktree_entries(
    repo_path: String,
    sources: Vec<String>,
    target_dir: String,
    copy_suffix: Option<String>,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        copy_entries_blocking(&repo_path, &sources, &target_dir, copy_suffix.as_deref().unwrap_or("copy"))
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn copy_entries_blocking(
    repo_path: &str,
    sources: &[String],
    target_dir: &str,
    suffix: &str,
) -> Result<Vec<String>, String> {
    let root = repo_root(repo_path)?;
    let target = if target_dir.trim_matches(['/', '\\']).is_empty() {
        root.clone()
    } else {
        resolve_existing(&root, target_dir)?
    };
    if !target.is_dir() {
        return Err("O destino não é uma pasta".to_string());
    }
    let target_canonical = fs::canonicalize(&target).map_err(|e| e.to_string())?;

    let mut created = Vec::new();
    for source in sources {
        let source_path = resolve_existing(&root, source)?;
        let source_canonical = fs::canonicalize(&source_path).map_err(|e| e.to_string())?;
        if source_path.is_dir() && target_canonical.starts_with(&source_canonical) {
            return Err(format!("Não é possível colar a pasta {source} dentro dela mesma"));
        }
        let name = source_path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .ok_or_else(|| format!("Caminho inválido: {source}"))?;
        let destination = free_name(&target, &name, suffix);
        copy_recursive(&source_path, &destination)?;
        created.push(to_relative(&root, &destination));
    }
    Ok(created)
}

/// Move arquivos e pastas para a lixeira do sistema (dá para recuperar).
#[tauri::command]
pub async fn delete_worktree_entries(repo_path: String, paths: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = repo_root(&repo_path)?;
        let mut resolved = Vec::new();
        for path in &paths {
            let full = resolve_existing(&root, path)?;
            if fs::canonicalize(&full).map_err(|e| e.to_string())? == root {
                return Err("A raiz do repositório não pode ser excluída".to_string());
            }
            resolved.push(full);
        }
        trash::delete_all(&resolved).map_err(|e| format!("Não foi possível mover para a lixeira: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_repo(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("files-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src/sub")).unwrap();
        fs::create_dir_all(dir.join(".git")).unwrap();
        fs::write(dir.join("src/a.ts"), "a").unwrap();
        fs::write(dir.join("src/sub/b.ts"), "b").unwrap();
        fs::write(dir.join(".env"), "x").unwrap();
        dir
    }

    #[test]
    fn copies_with_free_names() {
        let repo = temp_repo("names");
        let path = repo.to_string_lossy().to_string();
        let first = copy_entries_blocking(&path, &["src/a.ts".into()], "src", "copy").unwrap();
        let second = copy_entries_blocking(&path, &["src/a.ts".into()], "src", "copy").unwrap();
        let dot = copy_entries_blocking(&path, &[".env".into()], "", "copy").unwrap();
        assert_eq!(first, vec!["src/a - copy.ts"]);
        assert_eq!(second, vec!["src/a - copy 2.ts"]);
        assert_eq!(dot, vec![".env - copy"]);
    }

    #[test]
    fn copies_folders_recursively_and_into_other_folder() {
        let repo = temp_repo("folders");
        let path = repo.to_string_lossy().to_string();
        let created = copy_entries_blocking(&path, &["src/sub".into()], "", "copy").unwrap();
        assert_eq!(created, vec!["sub"]);
        assert_eq!(fs::read_to_string(repo.join("sub/b.ts")).unwrap(), "b");
    }

    #[test]
    fn refuses_unsafe_paths() {
        let repo = temp_repo("unsafe");
        let path = repo.to_string_lossy().to_string();
        assert!(copy_entries_blocking(&path, &["../x".into()], "", "copy").is_err());
        assert!(copy_entries_blocking(&path, &["src/a.ts".into()], ".git", "copy").is_err());
        assert!(copy_entries_blocking(&path, &["src".into()], "src/sub", "copy").is_err());
    }
}
