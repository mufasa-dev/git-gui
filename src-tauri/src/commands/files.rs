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

/// Caracteres que o Windows não aceita em nomes de arquivo.
const INVALID_NAME_CHARS: &[char] = &['<', '>', ':', '"', '/', '\\', '|', '?', '*'];

fn validate_name(name: &str) -> Result<(), String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return Err("invalid_name".to_string());
    }
    if trimmed != name || name.ends_with('.') || name.chars().any(|c| INVALID_NAME_CHARS.contains(&c) || c.is_control()) {
        return Err("invalid_name".to_string());
    }
    if name.eq_ignore_ascii_case(".git") {
        return Err("invalid_name".to_string());
    }
    Ok(())
}

/// Move com `rename`; se não der (outro disco), copia e apaga a origem.
fn move_path(source: &Path, destination: &Path) -> Result<(), String> {
    if fs::rename(source, destination).is_ok() {
        return Ok(());
    }
    copy_recursive(source, destination)?;
    if source.is_dir() {
        fs::remove_dir_all(source).map_err(|e| e.to_string())
    } else {
        fs::remove_file(source).map_err(|e| e.to_string())
    }
}

/// Mesmo arquivo com outra caixa ("a.ts" -> "A.ts") em disco que ignora maiúsculas.
fn is_same_entry(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// Move (recortar + colar) arquivos e pastas para dentro de `target_dir` ("" = raiz).
/// Falha com "exists:<nome>" se já houver um item com o mesmo nome no destino.
#[tauri::command]
pub async fn move_worktree_entries(
    repo_path: String,
    sources: Vec<String>,
    target_dir: String,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || move_entries_blocking(&repo_path, &sources, &target_dir))
        .await
        .map_err(|e| e.to_string())?
}

pub fn move_entries_blocking(repo_path: &str, sources: &[String], target_dir: &str) -> Result<Vec<String>, String> {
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

    // Valida tudo antes de mover qualquer coisa.
    let mut plan = Vec::new();
    for source in sources {
        let source_path = resolve_existing(&root, source)?;
        let source_canonical = fs::canonicalize(&source_path).map_err(|e| e.to_string())?;
        if source_canonical == root {
            return Err("A raiz do repositório não pode ser movida".to_string());
        }
        if source_path.is_dir() && target_canonical.starts_with(&source_canonical) {
            return Err(format!("Não é possível mover a pasta {source} para dentro dela mesma"));
        }
        let name = source_path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .ok_or_else(|| format!("Caminho inválido: {source}"))?;
        let destination = target.join(&name);
        // Já está nessa pasta: nada a fazer.
        if source_canonical.parent() == Some(target_canonical.as_path()) {
            plan.push((source_path, destination, true));
            continue;
        }
        if destination.exists() {
            return Err(format!("exists:{name}"));
        }
        plan.push((source_path, destination, false));
    }

    let mut moved = Vec::new();
    for (source, destination, same_place) in plan {
        if !same_place {
            move_path(&source, &destination)?;
        }
        moved.push(to_relative(&root, &destination));
    }
    Ok(moved)
}

/// Renomeia um arquivo ou pasta (mesma pasta). Retorna o novo caminho relativo.
/// Erros: "invalid_name" ou "exists:<nome>".
#[tauri::command]
pub async fn rename_worktree_entry(repo_path: String, path: String, new_name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || rename_entry_blocking(&repo_path, &path, &new_name))
        .await
        .map_err(|e| e.to_string())?
}

pub fn rename_entry_blocking(repo_path: &str, path: &str, new_name: &str) -> Result<String, String> {
    validate_name(new_name)?;
    let root = repo_root(repo_path)?;
    let source = resolve_existing(&root, path)?;
    if fs::canonicalize(&source).map_err(|e| e.to_string())? == root {
        return Err("A raiz do repositório não pode ser renomeada".to_string());
    }
    let parent = source.parent().ok_or("Caminho inválido")?.to_path_buf();
    let destination = parent.join(new_name);
    if destination == source {
        return Ok(to_relative(&root, &destination));
    }

    if destination.exists() {
        if !is_same_entry(&source, &destination) {
            return Err(format!("exists:{new_name}"));
        }
        // Só mudou maiúscula/minúscula: passa por um nome temporário.
        let temp = parent.join(format!(".{new_name}.renaming-{}", std::process::id()));
        fs::rename(&source, &temp).map_err(|e| e.to_string())?;
        fs::rename(&temp, &destination).map_err(|e| e.to_string())?;
    } else {
        fs::rename(&source, &destination).map_err(|e| e.to_string())?;
    }
    Ok(to_relative(&root, &destination))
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

    #[test]
    fn moves_entries_and_refuses_conflicts() {
        let repo = temp_repo("move");
        let path = repo.to_string_lossy().to_string();
        let moved = move_entries_blocking(&path, &["src/a.ts".into()], "").unwrap();
        assert_eq!(moved, vec!["a.ts"]);
        assert!(repo.join("a.ts").exists() && !repo.join("src/a.ts").exists());
        // mesma pasta: não faz nada
        assert_eq!(move_entries_blocking(&path, &["a.ts".into()], "").unwrap(), vec!["a.ts"]);
        fs::write(repo.join("src/a.ts"), "outro").unwrap();
        assert_eq!(move_entries_blocking(&path, &["a.ts".into()], "src").unwrap_err(), "exists:a.ts");
        assert!(move_entries_blocking(&path, &["src".into()], "src/sub").is_err());
        let folder = move_entries_blocking(&path, &["src/sub".into()], "").unwrap();
        assert_eq!(folder, vec!["sub"]);
        assert_eq!(fs::read_to_string(repo.join("sub/b.ts")).unwrap(), "b");
    }

    #[test]
    fn renames_with_validation() {
        let repo = temp_repo("rename");
        let path = repo.to_string_lossy().to_string();
        assert_eq!(rename_entry_blocking(&path, "src/a.ts", "novo.ts").unwrap(), "src/novo.ts");
        assert_eq!(rename_entry_blocking(&path, "src/sub", "pasta").unwrap(), "src/pasta");
        assert_eq!(rename_entry_blocking(&path, "src/novo.ts", "pasta").unwrap_err(), "exists:pasta");
        for bad in ["", " a", "a/b", "a:b", "x?", "..", ".git", "nome."] {
            assert_eq!(rename_entry_blocking(&path, "src/novo.ts", bad).unwrap_err(), "invalid_name", "{bad}");
        }
        assert_eq!(rename_entry_blocking(&path, "src/novo.ts", "Novo.ts").unwrap(), "src/Novo.ts");
        assert!(repo.join("src/Novo.ts").exists());
    }
}
