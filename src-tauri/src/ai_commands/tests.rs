use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::thread::{self, JoinHandle};

use super::*;

#[test]
fn normalizes_origins_and_preserves_api_prefixes() {
    let endpoint = Endpoint::parse(" HTTPS://BÜCHER.example:443/api%2Fproxy/v1// ").unwrap();
    assert_eq!(endpoint.origin, "https://xn--bcher-kva.example");
    assert_eq!(
        endpoint.route(&["chat", "completions"]).as_str(),
        "https://xn--bcher-kva.example/api%2Fproxy/v1/chat/completions"
    );
    assert_eq!(
        Endpoint::parse("https://example.test")
            .unwrap()
            .route(&["models"])
            .path(),
        "/models"
    );
    assert_eq!(
        Endpoint::parse("https://EXAMPLE.test:8443/v1")
            .unwrap()
            .origin,
        "https://example.test:8443"
    );
    assert_eq!(
        Endpoint::parse("http://[::1]:80/v1").unwrap().origin,
        "http://[::1]"
    );
}

#[test]
fn restricts_cleartext_to_loopback_and_rejects_ambiguous_urls() {
    for url in [
        "http://localhost:11434/v1",
        "http://127.1.2.3",
        "http://[::ffff:127.0.0.1]",
    ] {
        assert!(Endpoint::parse(url).unwrap().loopback, "{url}");
    }
    for url in [
        "http://localhost.example.test",
        "http://192.168.1.1:11434",
        "http://[::]",
        "https://example.test:0",
        "https://user:secret@example.test",
        "https://@example.test",
        "https://example.test/v1?key=fake",
        "https://example.test/v1#",
        "https:///example.test",
        "https://local\thost",
        "https://example.test\\@localhost",
        "file:///example.test",
        "example.test",
    ] {
        assert_eq!(Endpoint::parse(url).err(), Some("invalid_url"), "{url}");
    }
    assert_eq!(bearer_header("bad\r\nheader").unwrap_err(), "invalid_key");
}

#[test]
fn lists_models_without_a_key_on_loopback() {
    let (base_url, server) = serve("200 OK", "", r#"{"data":[{"id":"first"},{"id":"second"}]}"#);
    let base_url = base_url.replacen("127.0.0.1", "localhost", 1);
    let models = tauri::async_runtime::block_on(ai_list_models(base_url)).unwrap();
    assert_eq!(models, ["first", "second"]);
    let (headers, body) = server.join().unwrap();
    assert!(headers.starts_with("GET /proxy/v1/models HTTP/1.1\r\n"));
    assert!(!headers.to_ascii_lowercase().contains("authorization:"));
    assert!(body.is_empty());
}

#[test]
fn returns_only_safe_codes_for_http_and_response_errors() {
    for (status, body, expected) in [
        (
            "401 Unauthorized",
            "private provider details",
            "unauthenticated",
        ),
        (
            "403 Forbidden",
            "private provider details",
            "unauthenticated",
        ),
        (
            "429 Too Many Requests",
            "private provider details",
            "rate_limited",
        ),
        ("404 Not Found", "private provider details", "unavailable"),
        (
            "503 Service Unavailable",
            "private provider details",
            "unavailable",
        ),
        ("200 OK", "private provider details", "invalid_response"),
        ("200 OK", r#"{"data":[{"id":""}]}"#, "invalid_response"),
    ] {
        let (base_url, server) = serve(status, "", body);
        assert_eq!(
            tauri::async_runtime::block_on(ai_list_models(base_url)),
            Err(expected)
        );
        server.join().unwrap();
    }
    let (base_url, server) = serve("404 Not Found", "", "private provider details");
    assert_eq!(
        tauri::async_runtime::block_on(ai_complete(base_url, "missing".into(), vec![])),
        Err("model")
    );
    server.join().unwrap();
    let (base_url, server) = serve("200 OK", "", r#"{"choices":[]}"#);
    assert_eq!(
        tauri::async_runtime::block_on(ai_complete(base_url, "test".into(), vec![])),
        Err("invalid_response")
    );
    server.join().unwrap();
}

#[cfg(windows)]
#[test]
fn uses_windows_credentials_for_completion_and_never_follows_redirects() {
    let target = TcpListener::bind("127.0.0.1:0").unwrap();
    target.set_nonblocking(true).unwrap();
    let other_origin = format!("http://{}", target.local_addr().unwrap());
    let location = format!("Location: {other_origin}/receive\r\n");
    let (redirect_url, redirect_server) =
        serve("307 Temporary Redirect", &location, "private redirect");
    let (base_url, server) = serve(
        "200 OK",
        "",
        r#"{"choices":[{"message":{"content":"OK"}}]}"#,
    );
    let endpoint = Endpoint::parse(&base_url).unwrap();
    let redirect = Endpoint::parse(&redirect_url).unwrap();
    let _cleanup = ClearTestCredentials([endpoint.origin.clone(), redirect.origin.clone()]);

    tauri::async_runtime::block_on(async {
        assert!(!ai_get_key_status(base_url.clone()).await.unwrap());
        ai_set_key(base_url.clone(), "fixture-first".into())
            .await
            .unwrap();
        ai_set_key(endpoint.origin.clone(), "fixture-updated".into())
            .await
            .unwrap();
        assert!(
            ai_get_key_status(format!("{}/another-path", endpoint.origin))
                .await
                .unwrap()
        );
        assert!(!ai_get_key_status(other_origin).await.unwrap());
        let secure_url = base_url.replacen("http:", "https:", 1);
        assert!(!ai_get_key_status(secure_url).await.unwrap());
        let remote = format!(
            "https://cailens-ai-fixture.invalid:{}",
            endpoint.base_url.port().unwrap()
        );
        assert_eq!(ai_list_models(remote).await, Err("required_key"));

        let messages = vec![Message {
            role: "user".into(),
            content: "Say OK".into(),
        }];
        assert_eq!(
            ai_complete(base_url.clone(), "fixture-model".into(), messages)
                .await
                .unwrap(),
            "OK"
        );
        ai_set_key(redirect_url.clone(), "fixture-redirect".into())
            .await
            .unwrap();
        assert_eq!(
            ai_complete(redirect_url, "fixture-model".into(), vec![]).await,
            Err("unavailable")
        );

        ai_set_key(base_url.clone(), String::new()).await.unwrap();
        ai_set_key(base_url.clone(), String::new()).await.unwrap();
        assert!(!ai_get_key_status(base_url).await.unwrap());
    });

    let (headers, body) = server.join().unwrap();
    assert!(headers.starts_with("POST /proxy/v1/chat/completions HTTP/1.1\r\n"));
    assert!(headers.contains("authorization: Bearer fixture-updated\r\n"));
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&body).unwrap(),
        serde_json::json!({
            "model": "fixture-model",
            "messages": [{"role": "user", "content": "Say OK"}],
            "stream": false
        })
    );
    let (headers, _) = redirect_server.join().unwrap();
    assert!(headers.contains("authorization: Bearer fixture-redirect\r\n"));
    assert_eq!(
        target.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

#[cfg(windows)]
struct ClearTestCredentials([String; 2]);

#[cfg(windows)]
impl Drop for ClearTestCredentials {
    fn drop(&mut self) {
        for origin in &self.0 {
            let _ = credentials::write(origin, String::new());
        }
    }
}

fn serve(status: &str, extra_headers: &str, body: &str) -> (String, JoinHandle<(String, Vec<u8>)>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base_url = format!("http://{}/proxy/v1/", listener.local_addr().unwrap());
    let reply = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n{extra_headers}Connection: close\r\n\r\n{body}",
        body.len()
    );
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut reader = BufReader::new(&mut stream);
        let mut headers = String::new();
        loop {
            let mut line = String::new();
            assert_ne!(reader.read_line(&mut line).unwrap(), 0);
            if line == "\r\n" {
                break;
            }
            headers.push_str(&line);
        }
        let content_length = headers
            .lines()
            .find_map(|line| {
                let (name, value) = line.split_once(':')?;
                if name.eq_ignore_ascii_case("content-length") {
                    Some(value.trim().parse().unwrap())
                } else {
                    None
                }
            })
            .unwrap_or(0);
        let mut body = vec![0; content_length];
        reader.read_exact(&mut body).unwrap();
        stream.write_all(reply.as_bytes()).unwrap();
        (headers, body)
    });
    (base_url, server)
}
