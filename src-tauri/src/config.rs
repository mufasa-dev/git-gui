//! Configuração pública do app (URLs, client IDs, anon keys).
//!
//! Os valores são embutidos no binário pelo `build.rs` (a partir do `.env` no
//! momento do build), então funcionam no app instalado, onde não existe `.env`.
//! Em desenvolvimento, uma variável de ambiente com o mesmo nome sobrescreve o
//! valor embutido.

fn resolve(name: &str, compiled: Option<&'static str>) -> Result<String, String> {
    std::env::var(name)
        .ok()
        .filter(|value| !value.trim().is_empty())
        .or_else(|| compiled.map(str::to_string))
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            format!("Configuração ausente: {name}. Defina-a no .env antes de compilar o app.")
        })
}

pub fn supabase_url() -> Result<String, String> {
    resolve("SUPABASE_URL", option_env!("DEVBROOK_SUPABASE_URL"))
}

pub fn supabase_anon_key() -> Result<String, String> {
    resolve("SUPABASE_ANON_KEY", option_env!("DEVBROOK_SUPABASE_ANON_KEY"))
}

pub fn go_api_url() -> Result<String, String> {
    resolve("GO_API_URL", option_env!("DEVBROOK_GO_API_URL"))
}

pub fn polar_checkout_id() -> Result<String, String> {
    resolve("POLAR_CHECKOUT_ID", option_env!("DEVBROOK_POLAR_CHECKOUT_ID"))
}

pub fn github_client_id() -> Result<String, String> {
    resolve("GITHUB_CLIENT_ID", option_env!("DEVBROOK_GITHUB_CLIENT_ID"))
}

#[cfg(test)]
mod tests {
    use super::resolve;

    #[test]
    fn falls_back_to_compiled_value() {
        let value = resolve("DEVBROOK_TEST_UNSET_VAR", Some(" https://api.example.com "));
        assert_eq!(value.unwrap(), "https://api.example.com");
    }

    #[test]
    fn errors_when_missing_everywhere() {
        let err = resolve("DEVBROOK_TEST_UNSET_VAR", None).unwrap_err();
        assert!(err.contains("DEVBROOK_TEST_UNSET_VAR"));
    }

    #[test]
    fn empty_compiled_value_is_missing() {
        assert!(resolve("DEVBROOK_TEST_UNSET_VAR", Some("  ")).is_err());
    }
}
