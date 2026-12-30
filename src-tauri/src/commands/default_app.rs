use crate::commands::merge::resolve_worktree_path;
use std::path::Path;

/// Programas, scripts e atalhos: "abrir" aqui seria executar algo que veio do repositório.
/// A mesma lista existe em `src/utils/file.ts`, para decidir qual botão mostrar.
const BLOCKED_EXTENSIONS: &[&str] = &[
    "exe", "msi", "msix", "appx", "com", "scr", "pif", "cpl", "msc", "bat", "cmd", "ps1", "psm1", "vbs", "vbe",
    "js", "jse", "wsf", "wsh", "hta", "reg", "lnk", "url", "inf", "chm", "jar", "jnlp", "sh", "bash", "zsh", "run",
    "bin", "appimage", "desktop", "deb", "rpm", "flatpakref", "app", "command", "pkg", "dmg", "apk", "py", "pyw",
    "pl", "rb", "dll", "so", "dylib", "o", "a", "lib", "pdb", "class", "pyc", "wasm",
];

fn is_safe_to_open(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| !BLOCKED_EXTENSIONS.contains(&extension.to_ascii_lowercase().as_str()))
}

/// Confere o arquivo e devolve o caminho a abrir.
fn file_to_open(repo_path: &str, file: &str) -> Result<String, String> {
    let resolved = resolve_worktree_path(repo_path, file)?;
    if !resolved.is_file() {
        return Err("Este arquivo não existe na pasta do projeto.".to_string());
    }
    // Um link simbólico `foto.png` pode apontar para um programa: confere também o destino.
    let target = std::fs::canonicalize(&resolved).map_err(|error| error.to_string())?;
    if !is_safe_to_open(&resolved) || !is_safe_to_open(&target) {
        return Err("Por segurança, programas e scripts não são abertos por aqui.".to_string());
    }

    // O caminho do canonicalize no Windows começa com `\\?\`, que muitos programas não aceitam.
    let path = Path::new(repo_path).join(file).to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    let path = path.replace('/', "\\");
    Ok(path)
}

#[tauri::command]
pub async fn open_in_default_app(repo_path: String, file: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = file_to_open(&repo_path, &file)?;
        tauri_plugin_opener::open_path(path, None::<&str>)
            .map_err(|error| format!("Não foi possível abrir o arquivo: {}", error))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::operation::tests::TestRepo;

    #[test]
    fn opens_documents_but_never_programs() {
        let repo = TestRepo::new();
        for name in ["Partituras do Aurix.pdf", "contrato.DOCX", "instalar.EXE", "script.sh", "programa"] {
            repo.write(name, "x");
        }
        assert!(file_to_open(repo.path(), "Partituras do Aurix.pdf").unwrap().ends_with("Partituras do Aurix.pdf"));
        assert!(file_to_open(repo.path(), "contrato.DOCX").is_ok());
        assert!(file_to_open(repo.path(), "instalar.EXE").is_err());
        assert!(file_to_open(repo.path(), "script.sh").is_err());
        assert!(file_to_open(repo.path(), "programa").is_err());
    }

    #[test]
    fn refuses_missing_and_outside_files() {
        let repo = TestRepo::new();
        assert!(file_to_open(repo.path(), "sumiu.pdf").is_err());
        assert!(file_to_open(repo.path(), "../fora.pdf").is_err());
        assert!(file_to_open(repo.path(), "/etc/hosts.pdf").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_links_to_programs() {
        let repo = TestRepo::new();
        repo.write("script.sh", "x");
        std::os::unix::fs::symlink("script.sh", Path::new(repo.path()).join("foto.png")).unwrap();
        assert!(file_to_open(repo.path(), "foto.png").is_err());
    }
}
