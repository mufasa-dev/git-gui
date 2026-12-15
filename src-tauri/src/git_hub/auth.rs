//! Login no GitHub via **Device Flow** (OAuth 2.0 Device Authorization Grant).
//!
//! Esse fluxo foi feito para apps instalados: ele só precisa do `client_id`
//! (que é público) e não usa `client_secret`, então nenhum segredo precisa ir
//! dentro do executável. Também não depende do SO reabrir o app pelo protocolo
//! `dev-brook://`.
//!
//! ⚠️ É preciso marcar "Enable Device Flow" nas configurações do OAuth App em
//! https://github.com/settings/developers.

use crate::config;
use serde::{Deserialize, Serialize};

const DEVICE_CODE_URL: &str = "https://github.com/login/device/code";
const ACCESS_TOKEN_URL: &str = "https://github.com/login/oauth/access_token";
const DEVICE_GRANT_TYPE: &str = "urn:ietf:params:oauth:grant-type:device_code";
const SCOPES: &str = "repo user workflow";

#[derive(Deserialize)]
struct DeviceCodeResponse {
    device_code: Option<String>,
    user_code: Option<String>,
    verification_uri: Option<String>,
    expires_in: Option<u64>,
    interval: Option<u64>,
    error: Option<String>,
    error_description: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCodeInfo {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: Option<String>,
    interval: Option<u64>,
    error: Option<String>,
    error_description: Option<String>,
}

/// Resultado de uma tentativa de polling. O front continua chamando
/// `github_device_poll` enquanto receber `pending` ou `slowDown`.
#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum DevicePollResult {
    Pending,
    SlowDown { interval: u64 },
    Success { token: String },
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("DevBrook")
        .build()
        .map_err(|e| e.to_string())
}

fn parse_device_code_response(
    status: reqwest::StatusCode,
    body: &str,
) -> Result<DeviceCodeInfo, String> {
    let data: DeviceCodeResponse = serde_json::from_str(body)
        .map_err(|_| "Resposta inválida do GitHub ao iniciar o login.".to_string())?;

    if let Some(error) = data.error {
        if error == "device_flow_disabled" {
            return Err(
                "O Device Flow está desativado no OAuth App do GitHub. Ative \"Enable Device Flow\" nas configurações do app."
                    .to_string(),
            );
        }
        return Err(data.error_description.unwrap_or(error));
    }
    if !status.is_success() {
        return Err(format!("GitHub retornou HTTP {}.", status.as_u16()));
    }

    match (data.device_code, data.user_code, data.verification_uri) {
        (Some(device_code), Some(user_code), Some(verification_uri)) => Ok(DeviceCodeInfo {
            device_code,
            user_code,
            verification_uri,
            expires_in: data.expires_in.unwrap_or(900),
            interval: data.interval.unwrap_or(5).max(1),
        }),
        _ => Err("O GitHub não retornou o código de verificação.".to_string()),
    }
}

fn parse_poll_response(body: &str) -> Result<DevicePollResult, String> {
    let data: TokenResponse = serde_json::from_str(body)
        .map_err(|_| "Resposta inválida do GitHub durante a autenticação.".to_string())?;

    if let Some(token) = data.access_token.filter(|t| !t.trim().is_empty()) {
        return Ok(DevicePollResult::Success {
            token: token.trim().to_string(),
        });
    }

    match data.error.as_deref() {
        Some("authorization_pending") => Ok(DevicePollResult::Pending),
        Some("slow_down") => Ok(DevicePollResult::SlowDown {
            interval: data.interval.unwrap_or(10),
        }),
        Some("expired_token") => {
            Err("O código expirou. Inicie o login novamente.".to_string())
        }
        Some("access_denied") => Err("Autorização cancelada no GitHub.".to_string()),
        Some(error) => Err(data
            .error_description
            .unwrap_or_else(|| format!("Erro do GitHub: {error}"))),
        None => Err("O GitHub não retornou um token de acesso.".to_string()),
    }
}

/// Inicia o Device Flow: devolve o código que o usuário deve digitar em
/// `verification_uri` (https://github.com/login/device).
#[tauri::command]
pub async fn github_device_start() -> Result<DeviceCodeInfo, String> {
    let client_id = config::github_client_id()?;

    let response = http_client()?
        .post(DEVICE_CODE_URL)
        .header("Accept", "application/json")
        .form(&[("client_id", client_id.as_str()), ("scope", SCOPES)])
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let status = response.status();
    let body = response.text().await.map_err(|e| e.to_string())?;
    parse_device_code_response(status, &body)
}

/// Uma tentativa de troca do `device_code` pelo token. Quem controla o
/// intervalo entre as tentativas é o front (respeitando `interval`/`slowDown`).
#[tauri::command]
pub async fn github_device_poll(device_code: String) -> Result<DevicePollResult, String> {
    let client_id = config::github_client_id()?;

    let response = http_client()?
        .post(ACCESS_TOKEN_URL)
        .header("Accept", "application/json")
        .form(&[
            ("client_id", client_id.as_str()),
            ("device_code", device_code.as_str()),
            ("grant_type", DEVICE_GRANT_TYPE),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let body = response.text().await.map_err(|e| e.to_string())?;
    parse_poll_response(&body)
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::StatusCode;

    #[test]
    fn parses_device_code() {
        let info = parse_device_code_response(
            StatusCode::OK,
            r#"{"device_code":"dc","user_code":"ABCD-1234","verification_uri":"https://github.com/login/device","expires_in":899,"interval":5}"#,
        )
        .unwrap();
        assert_eq!(info.user_code, "ABCD-1234");
        assert_eq!(info.interval, 5);
    }

    #[test]
    fn explains_disabled_device_flow() {
        let err = parse_device_code_response(
            StatusCode::BAD_REQUEST,
            r#"{"error":"device_flow_disabled"}"#,
        )
        .unwrap_err();
        assert!(err.contains("Enable Device Flow"));
    }

    #[test]
    fn poll_pending_and_slow_down() {
        assert_eq!(
            parse_poll_response(r#"{"error":"authorization_pending"}"#).unwrap(),
            DevicePollResult::Pending
        );
        assert_eq!(
            parse_poll_response(r#"{"error":"slow_down","interval":10}"#).unwrap(),
            DevicePollResult::SlowDown { interval: 10 }
        );
    }

    #[test]
    fn poll_success() {
        assert_eq!(
            parse_poll_response(r#"{"access_token":"gho_x","token_type":"bearer"}"#).unwrap(),
            DevicePollResult::Success {
                token: "gho_x".into()
            }
        );
    }

    #[test]
    fn poll_terminal_errors() {
        assert!(parse_poll_response(r#"{"error":"expired_token"}"#).is_err());
        assert!(parse_poll_response(r#"{"error":"access_denied"}"#).is_err());
        assert!(parse_poll_response(r#"{"token_type":"bearer"}"#).is_err());
    }

    #[test]
    fn serializes_poll_result_for_frontend() {
        let json = serde_json::to_string(&DevicePollResult::SlowDown { interval: 10 }).unwrap();
        assert_eq!(json, r#"{"status":"slowDown","interval":10}"#);
        let json = serde_json::to_string(&DevicePollResult::Success { token: "t".into() }).unwrap();
        assert_eq!(json, r#"{"status":"success","token":"t"}"#);
    }
}
