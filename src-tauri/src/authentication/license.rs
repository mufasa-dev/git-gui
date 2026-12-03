use crate::config;
use crate::models::license::LicenseDetails;

#[tauri::command]
pub async fn check_license(token: String) -> Result<LicenseDetails, String> {
    let client = reqwest::Client::new();
    let api_url = config::go_api_url()?;
    let endpoint = format!("{}/api/v1/license/check", api_url);

    let response = client
        .get(endpoint)
        .header("Authorization", format!("Bearer {}", token))
        .send()
        .await
        .map_err(|e| format!("Erro na requisição de licença: {}", e))?;

    if !response.status().is_success() {
        return Err(format!(
            "Erro da API Go (Licença): Status {}",
            response.status()
        ));
    }

    let details: LicenseDetails = response
        .json()
        .await
        .map_err(|e| format!("Erro ao processar dados da licença: {}", e))?;

    Ok(details)
}

#[tauri::command]
pub async fn get_subscription_plans() -> Result<serde_json::Value, String> {
    let api_url = config::go_api_url()?;
    let endpoint = format!("{}/api/v1/plans", api_url);

    let client = reqwest::Client::new();
    let response = client
        .get(endpoint)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let json = response
        .json::<serde_json::Value>()
        .await
        .map_err(|e| e.to_string())?;
    Ok(json)
}

#[tauri::command]
pub async fn open_checkout(user_id: String) -> Result<(), String> {
    let checkout_id = config::polar_checkout_id()?;

    let mut url = reqwest::Url::parse("https://buy.polar.sh/")
        .and_then(|base| base.join(checkout_id.trim()))
        .map_err(|e| format!("POLAR_CHECKOUT_ID inválido: {}", e))?;
    url.query_pairs_mut()
        .append_pair("metadata[user_id]", &user_id);

    tauri_plugin_opener::open_url(url.as_str(), None::<&str>).map_err(|e| e.to_string())?;

    Ok(())
}
