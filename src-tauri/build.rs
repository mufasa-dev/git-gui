use std::path::Path;

/// Variáveis de configuração *públicas* que são embutidas no binário em tempo
/// de compilação. Elas são lidas (nesta ordem) do ambiente do processo de build,
/// de `src-tauri/.env` e do `.env` da raiz do projeto.
///
/// ⚠️ Só coloque aqui valores que podem ser públicos (URLs, client IDs, anon keys).
/// Qualquer coisa embutida no executável pode ser extraída por quem baixar o app,
/// então segredos (client secrets, chaves de API privadas) NUNCA devem entrar aqui.
const PUBLIC_BUILD_VARS: &[(&str, &[&str])] = &[
    ("SUPABASE_URL", &["SUPABASE_URL"]),
    ("SUPABASE_ANON_KEY", &["SUPABASE_ANON_KEY"]),
    ("GO_API_URL", &["GO_API_URL"]),
    ("POLAR_CHECKOUT_ID", &["POLAR_CHECKOUT_ID"]),
    // O client ID do GitHub é público; aceitamos também o nome antigo do front.
    ("GITHUB_CLIENT_ID", &["GITHUB_CLIENT_ID", "VITE_GITHUB_CLIENT_ID"]),
];

fn read_env_file(path: &Path) -> Vec<(String, String)> {
    println!("cargo:rerun-if-changed={}", path.display());
    match dotenvy::from_path_iter(path) {
        Ok(iter) => iter.filter_map(Result::ok).collect(),
        Err(_) => Vec::new(),
    }
}

fn main() {
    let local = read_env_file(Path::new(".env"));
    let root = read_env_file(Path::new("../.env"));

    for (target, sources) in PUBLIC_BUILD_VARS {
        let mut value = None;
        for source in *sources {
            println!("cargo:rerun-if-env-changed={source}");
            value = std::env::var(source)
                .ok()
                .or_else(|| local.iter().find(|(k, _)| k == source).map(|(_, v)| v.clone()))
                .or_else(|| root.iter().find(|(k, _)| k == source).map(|(_, v)| v.clone()))
                .filter(|v| !v.trim().is_empty());
            if value.is_some() {
                break;
            }
        }

        match value {
            Some(value) => println!("cargo:rustc-env=DEVBROOK_{target}={}", value.trim()),
            None => println!("cargo:warning=Variável de build {target} não definida; o recurso que depende dela ficará indisponível."),
        }
    }

    tauri_build::build()
}
