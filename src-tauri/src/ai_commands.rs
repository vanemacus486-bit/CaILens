use std::time::Duration;

use reqwest::header::{HeaderValue, AUTHORIZATION};
use reqwest::{Client, RequestBuilder, StatusCode};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use url::{Host, Url};

#[cfg(windows)]
mod credentials;

#[cfg(not(windows))]
mod credentials {
    use super::AiResult;

    pub(super) fn read(_: &str) -> AiResult<Option<String>> {
        Ok(None)
    }

    pub(super) fn write(_: &str, key: String) -> AiResult<()> {
        if key.is_empty() {
            Ok(())
        } else {
            Err("unavailable")
        }
    }
}

type AiResult<T> = Result<T, &'static str>;
const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;

#[cfg(test)]
mod tests;

struct Endpoint {
    base_url: Url,
    origin: String,
    loopback: bool,
}

impl Endpoint {
    fn parse(base_url: &str) -> AiResult<Self> {
        let input = base_url.trim();
        let (_, rest) = input.split_once("://").ok_or("invalid_url")?;
        let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
        if authority.is_empty()
            || authority.contains('@')
            || input.contains('\\')
            || input.chars().any(char::is_control)
        {
            return Err("invalid_url");
        }

        let base_url = Url::parse(input).map_err(|_| "invalid_url")?;
        let loopback = match base_url.host() {
            Some(Host::Domain(domain)) => domain == "localhost",
            Some(Host::Ipv4(ip)) => ip.is_loopback(),
            Some(Host::Ipv6(ip)) => {
                ip.is_loopback() || ip.to_ipv4_mapped().is_some_and(|ip| ip.is_loopback())
            }
            None => return Err("invalid_url"),
        };
        let allowed_scheme =
            base_url.scheme() == "https" || (base_url.scheme() == "http" && loopback);
        if !allowed_scheme
            || base_url.port() == Some(0)
            || base_url.query().is_some()
            || base_url.fragment().is_some()
        {
            return Err("invalid_url");
        }

        let origin = base_url.origin().ascii_serialization();
        Ok(Self {
            base_url,
            origin,
            loopback,
        })
    }

    fn route(&self, suffix: &[&str]) -> Url {
        let mut url = self.base_url.clone();
        let path = url.path().trim_end_matches('/').to_owned();
        url.set_path(&path);
        url.path_segments_mut()
            .expect("HTTP(S) URL has path segments")
            .pop_if_empty()
            .extend(suffix.iter().copied());
        url
    }

    fn client(&self) -> AiResult<Client> {
        // Use the same TLS provider as the updater, even before its first request.
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
        let mut builder = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(45));
        if self.loopback {
            builder = builder.no_proxy().resolve_to_addrs(
                "localhost",
                &[
                    ([127, 0, 0, 1], 0).into(),
                    (std::net::Ipv6Addr::LOCALHOST, 0).into(),
                ],
            );
        }
        builder.build().map_err(|_| "unavailable")
    }

    async fn authorization(&self) -> AiResult<Option<HeaderValue>> {
        match read_key(self.origin.clone()).await? {
            Some(key) => Ok(Some(bearer_header(&key)?)),
            None if self.loopback => Ok(None),
            None => Err("required_key"),
        }
    }
}

fn bearer_header(key: &str) -> AiResult<HeaderValue> {
    if key.is_empty() || !key.bytes().all(|byte| byte.is_ascii_graphic()) {
        return Err("invalid_key");
    }
    let mut header = HeaderValue::from_str(&format!("Bearer {key}")).map_err(|_| "invalid_key")?;
    header.set_sensitive(true);
    Ok(header)
}

async fn read_key(origin: String) -> AiResult<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || credentials::read(&origin))
        .await
        .map_err(|_| "unavailable")?
}

#[tauri::command]
pub async fn ai_get_key_status(base_url: String) -> AiResult<bool> {
    let endpoint = Endpoint::parse(&base_url)?;
    Ok(read_key(endpoint.origin).await?.is_some())
}

#[tauri::command]
pub async fn ai_set_key(base_url: String, key: String) -> AiResult<()> {
    let endpoint = Endpoint::parse(&base_url)?;
    if !key.is_empty() {
        bearer_header(&key)?;
    }
    tauri::async_runtime::spawn_blocking(move || credentials::write(&endpoint.origin, key))
        .await
        .map_err(|_| "unavailable")?
}

#[derive(Deserialize)]
struct ModelList {
    data: Vec<Model>,
}

#[derive(Deserialize)]
struct Model {
    id: String,
}

#[tauri::command]
pub async fn ai_list_models(base_url: String) -> AiResult<Vec<String>> {
    let endpoint = Endpoint::parse(&base_url)?;
    let authorization = endpoint.authorization().await?;
    let request = endpoint.client()?.get(endpoint.route(&["models"]));
    let response: ModelList = request_json(request, authorization, false).await?;
    response
        .data
        .into_iter()
        .map(|model| {
            if model.id.trim().is_empty() {
                Err("invalid_response")
            } else {
                Ok(model.id)
            }
        })
        .collect()
}

#[derive(Deserialize, Serialize)]
pub struct Message {
    role: String,
    content: String,
}

#[derive(Serialize)]
struct CompletionRequest<'a> {
    model: &'a str,
    messages: &'a [Message],
    stream: bool,
}

#[derive(Deserialize)]
struct Completion {
    choices: Vec<Choice>,
}

#[derive(Deserialize)]
struct Choice {
    message: ChoiceMessage,
}

#[derive(Deserialize)]
struct ChoiceMessage {
    content: String,
}

#[tauri::command]
pub async fn ai_complete(
    base_url: String,
    model: String,
    messages: Vec<Message>,
) -> AiResult<String> {
    let endpoint = Endpoint::parse(&base_url)?;
    if model.trim().is_empty() {
        return Err("model");
    }
    let authorization = endpoint.authorization().await?;
    let request = endpoint
        .client()?
        .post(endpoint.route(&["chat", "completions"]))
        .json(&CompletionRequest {
            model: &model,
            messages: &messages,
            stream: false,
        });
    let response: Completion = request_json(request, authorization, true).await?;
    response
        .choices
        .into_iter()
        .next()
        .map(|choice| choice.message.content)
        .filter(|content| !content.trim().is_empty())
        .ok_or("invalid_response")
}

async fn request_json<T: DeserializeOwned>(
    mut request: RequestBuilder,
    header: Option<HeaderValue>,
    completion: bool,
) -> AiResult<T> {
    if let Some(header) = header {
        request = request.header(AUTHORIZATION, header);
    }
    let mut response = request.send().await.map_err(|_| "network")?;
    check_status(response.status(), completion)?;

    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "network")? {
        if chunk.len() > MAX_RESPONSE_BYTES - body.len() {
            return Err("invalid_response");
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|_| "invalid_response")
}

fn check_status(status: StatusCode, completion: bool) -> AiResult<()> {
    match status {
        status if status.is_success() => Ok(()),
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Err("unauthenticated"),
        StatusCode::TOO_MANY_REQUESTS => Err("rate_limited"),
        StatusCode::REQUEST_TIMEOUT => Err("network"),
        StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND | StatusCode::UNPROCESSABLE_ENTITY
            if completion =>
        {
            Err("model")
        }
        _ => Err("unavailable"),
    }
}
