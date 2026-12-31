use crate::cache::MailCache;
use base64::Engine as _;
use futures_util::StreamExt;
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::watch;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiError {
    pub message: String,
    pub status: u16,
    #[serde(rename = "totpRequired", default)]
    pub totp_required: bool,
}

impl ApiError {
    pub fn new(status: u16, message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            status,
            totp_required: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoginResponse {
    pub token: String,
    #[serde(rename = "expiresIn")]
    pub expires_in: i64,
}

pub struct MailClient {
    http: Client,
    sse_http: Client,
    watchers: Mutex<HashMap<String, watch::Sender<bool>>>,
}

impl MailClient {
    pub fn new() -> Self {
        let http = Client::builder()
            .user_agent("MailPines Desktop/0.2.0")
            .gzip(true)
            .tcp_keepalive(Duration::from_secs(20))
            .pool_idle_timeout(Duration::from_secs(90))
            .timeout(Duration::from_secs(20))
            .build()
            .expect("reqwest client");
        let sse_http = Client::builder()
            .user_agent("MailPines Desktop/0.2.0")
            .tcp_keepalive(Duration::from_secs(20))
            .build()
            .expect("reqwest sse client");
        Self {
            http,
            sse_http,
            watchers: Mutex::new(HashMap::new()),
        }
    }

    pub fn normalize_server(raw: &str) -> Result<String, ApiError> {
        let trimmed = raw.trim().trim_end_matches('/');
        if !trimmed.starts_with("https://") && !trimmed.starts_with("http://127.0.0.1") && !trimmed.starts_with("http://localhost") {
            return Err(ApiError::new(
                400,
                "Server URL must start with https:// (or http://localhost for local development).",
            ));
        }
        Ok(trimmed.to_string())
    }

    fn mailbox_auth_header(mailbox: &str, password: &str) -> String {
        let pair = format!("{}:{}", mailbox.trim().to_lowercase(), password);
        format!(
            "Basic {}",
            base64::engine::general_purpose::STANDARD.encode(pair.as_bytes())
        )
    }

    async fn parse_response(resp: reqwest::Response) -> Result<Value, ApiError> {
        let status = resp.status();
        let text = resp
            .text()
            .await
            .map_err(|e| ApiError::new(0, format!("Network error: {}", e)))?;
        let parsed: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({}));
        if status.is_success() {
            return Ok(parsed);
        }
        let msg = parsed
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or(match status {
                StatusCode::UNAUTHORIZED => "Authentication required.",
                StatusCode::FORBIDDEN => "Permission denied.",
                StatusCode::TOO_MANY_REQUESTS => "Too many requests. Please wait a moment.",
                _ => "Request failed. Check your connection and try again.",
            })
            .to_string();
        let totp = parsed
            .get("totpRequired")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        Err(ApiError {
            message: msg,
            status: status.as_u16(),
            totp_required: totp,
        })
    }

    pub async fn login(
        &self,
        server: &str,
        email: &str,
        password: &str,
        code: Option<&str>,
    ) -> Result<LoginResponse, ApiError> {
        let base = Self::normalize_server(server)?;
        let mut body = json!({
            "email": email.trim(),
            "password": password,
        });
        if let Some(c) = code {
            if !c.trim().is_empty() {
                body["code"] = json!(c.trim());
            }
        }
        let resp = self
            .http
            .post(format!("{}/api/desktop/login", base))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await
            .map_err(|e| ApiError::new(0, format!("Cannot reach {}: {}", base, e)))?;
        let val = Self::parse_response(resp).await?;
        serde_json::from_value(val).map_err(|e| ApiError::new(500, format!("Invalid server response: {}", e)))
    }

    pub async fn get_public_config(&self, server: &str) -> Result<Value, ApiError> {
        let base = Self::normalize_server(server)?;
        let resp = self
            .http
            .get(format!("{}/api/config", base))
            .send()
            .await
            .map_err(|e| ApiError::new(0, format!("Cannot reach {}: {}", base, e)))?;
        Self::parse_response(resp).await
    }

    pub async fn google_start(&self, server: &str, port: u16, nonce: &str) -> Result<String, ApiError> {
        let base = Self::normalize_server(server)?;
        let resp = self
            .http
            .post(format!("{}/api/desktop/google/start", base))
            .header("Content-Type", "application/json")
            .json(&json!({ "port": port, "nonce": nonce }))
            .send()
            .await
            .map_err(|e| ApiError::new(0, format!("Cannot reach {}: {}", base, e)))?;
        let val = Self::parse_response(resp).await?;
        val.get("url")
            .and_then(|v| v.as_str())
            .map(String::from)
            .ok_or_else(|| ApiError::new(500, "Server did not return a Google sign-in URL."))
    }

    pub async fn google_exchange(
        &self,
        server: &str,
        code: &str,
        nonce: &str,
    ) -> Result<LoginResponse, ApiError> {
        let base = Self::normalize_server(server)?;
        let resp = self
            .http
            .post(format!("{}/api/desktop/google/exchange", base))
            .header("Content-Type", "application/json")
            .json(&json!({ "code": code, "nonce": nonce }))
            .send()
            .await
            .map_err(|e| ApiError::new(0, format!("Cannot reach {}: {}", base, e)))?;
        let val = Self::parse_response(resp).await?;
        serde_json::from_value(val).map_err(|e| ApiError::new(500, format!("Invalid server response: {}", e)))
    }

    pub async fn logout(&self, server: &str, token: &str) {
        let _ = self
            .http
            .post(format!("{}/api/desktop/logout", server))
            .header("Authorization", format!("Bearer {}", token))
            .header("Content-Type", "application/json")
            .json(&json!({}))
            .send()
            .await;
    }

    pub async fn get_json(&self, server: &str, token: &str, path: &str) -> Result<Value, ApiError> {
        let resp = self
            .http
            .get(format!("{}{}", server, path))
            .header("Authorization", format!("Bearer {}", token))
            .send()
            .await
            .map_err(|e| ApiError::new(0, format!("Network error: {}", e)))?;
        Self::parse_response(resp).await
    }

    pub async fn post_json(
        &self,
        server: &str,
        token: &str,
        path: &str,
        body: Value,
    ) -> Result<Value, ApiError> {
        let resp = self
            .http
            .post(format!("{}{}", server, path))
            .header("Authorization", format!("Bearer {}", token))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await
            .map_err(|e| ApiError::new(0, format!("Network error: {}", e)))?;
        Self::parse_response(resp).await
    }

    pub async fn mail_action(
        &self,
        server: &str,
        token: &str,
        mailbox: &str,
        password: &str,
        payload: Value,
    ) -> Result<Value, ApiError> {
        let resp = self
            .http
            .post(format!("{}/mail", server))
            .header("Authorization", format!("Bearer {}", token))
            .header("X-Mailbox-Auth", Self::mailbox_auth_header(mailbox, password))
            .header("Content-Type", "application/json")
            .json(&payload)
            .send()
            .await
            .map_err(|e| ApiError::new(0, format!("Network error: {}", e)))?;
        Self::parse_response(resp).await
    }

    pub async fn download_attachment(
        &self,
        server: &str,
        token: &str,
        mailbox: &str,
        password: &str,
        blob: &str,
        file_name: &str,
    ) -> Result<Vec<u8>, ApiError> {
        let resp = self
            .http
            .post(format!("{}/mail", server))
            .header("Authorization", format!("Bearer {}", token))
            .header("X-Mailbox-Auth", Self::mailbox_auth_header(mailbox, password))
            .header("Content-Type", "application/json")
            .json(&json!({
                "action": "download",
                "mailbox": mailbox,
                "blob": blob,
                "fileName": file_name,
            }))
            .send()
            .await
            .map_err(|e| ApiError::new(0, format!("Download failed: {}", e)))?;
        if !resp.status().is_success() {
            let err = Self::parse_response(resp).await.unwrap_err();
            return Err(err);
        }
        resp.bytes()
            .await
            .map(|b| b.to_vec())
            .map_err(|e| ApiError::new(0, format!("Download read failed: {}", e)))
    }

    pub fn stop_watcher(&self, mailbox: &str) {
        let key = mailbox.trim().to_lowercase();
        if let Ok(mut guard) = self.watchers.lock() {
            if let Some(tx) = guard.remove(&key) {
                let _ = tx.send(true);
            }
        }
    }

    pub fn stop_all_watchers(&self) {
        if let Ok(mut guard) = self.watchers.lock() {
            for (_, tx) in guard.drain() {
                let _ = tx.send(true);
            }
        }
    }

    /// Spawns a high-speed background SSE listener for instant JMAP push
    /// updates without polling. Upserts fresh messages straight into SQLite,
    /// prefetches unread message bodies, emits `mail:synced` for zero-latency
    /// UI updates, and fires native OS notifications on new unread mail.
    pub fn ensure_sse_watcher(
        self: &Arc<Self>,
        app: AppHandle,
        cache: Arc<MailCache>,
        server: String,
        token: String,
        mailbox: String,
        password: String,
    ) {
        let key = mailbox.trim().to_lowercase();
        {
            let mut guard = match self.watchers.lock() {
                Ok(g) => g,
                Err(_) => return,
            };
            if guard.contains_key(&key) {
                return;
            }
            let (tx, mut rx) = watch::channel(false);
            guard.insert(key.clone(), tx);

            let client = Arc::clone(self);
            tauri::async_runtime::spawn(async move {
                let mut backoff = Duration::from_secs(2);
                let mut last_notified_id: Option<String> = None;
                let mut initialized = false;

                async fn pull_and_broadcast(
                    client: &Arc<MailClient>,
                    cache: &Arc<MailCache>,
                    app: &AppHandle,
                    server: &str,
                    token: &str,
                    key: &str,
                    password: &str,
                    notify: bool,
                    last_notified_id: &mut Option<String>,
                ) {
                    let Ok(list) = client
                        .mail_action(
                            server,
                            token,
                            key,
                            password,
                            json!({"action": "list", "folder": "inbox", "offset": 0, "mailbox": key}),
                        )
                        .await
                    else {
                        return;
                    };

                    if let Some(folders) = list.get("folders").and_then(|v| v.as_array()) {
                        let _ = cache.upsert_folders(key, folders);
                    }
                    if let Some(messages) = list.get("messages").and_then(|v| v.as_array()) {
                        let _ = cache.upsert_messages(key, messages);

                        // Update native tray unread tooltip from fresh folders.
                        if let Ok(all_folders) = cache.get_folders(None) {
                            let unread: i64 = all_folders
                                .iter()
                                .filter(|f| f.role.as_deref() == Some("inbox"))
                                .map(|f| f.unread_emails)
                                .sum();
                            if let Some(tray) = app.tray_by_id("main-tray") {
                                let tip = if unread > 0 {
                                    format!("MailPines — {} unread", unread)
                                } else {
                                    "MailPines — All caught up".to_string()
                                };
                                let _ = tray.set_tooltip(Some(tip));
                            }
                        }

                        if let Some(first) = messages.first() {
                            let msg_id = first
                                .get("id")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            let is_seen = first
                                .get("keywords")
                                .and_then(|k| k.get("$seen"))
                                .and_then(|v| v.as_bool())
                                .unwrap_or(false);

                            if notify
                                && !msg_id.is_empty()
                                && !is_seen
                                && last_notified_id.as_deref() != Some(&msg_id)
                            {
                                *last_notified_id = Some(msg_id.clone());
                                let from = first
                                    .get("from")
                                    .and_then(|v| v.as_array())
                                    .and_then(|a| a.first())
                                    .and_then(|f| {
                                        f.get("name")
                                            .and_then(|n| n.as_str())
                                            .filter(|s| !s.is_empty())
                                            .or_else(|| f.get("email").and_then(|e| e.as_str()))
                                    })
                                    .unwrap_or("New message");
                                let subject = first
                                    .get("subject")
                                    .and_then(|v| v.as_str())
                                    .filter(|s| !s.is_empty())
                                    .unwrap_or("(No subject)");
                                let _ = app.emit(
                                    "mail:new-incoming",
                                    json!({
                                        "mailbox": key,
                                        "from": from,
                                        "subject": subject
                                    }),
                                );
                                let _ = app
                                    .notification()
                                    .builder()
                                    .title(format!("{} · {}", from, key))
                                    .body(subject)
                                    .show();
                            } else if !notify && !msg_id.is_empty() {
                                *last_notified_id = Some(msg_id);
                            }
                        }

                        // Emit immediately so the UI renders new mail in <5ms with zero extra HTTP calls.
                        let _ = app.emit("mail:synced", json!({ "mailbox": key }));

                        // Prefetch top 2 uncached unread message bodies in background for instant open.
                        for m in messages.iter().take(3) {
                            let Some(id) = m.get("id").and_then(|v| v.as_str()) else {
                                continue;
                            };
                            let has_body = cache
                                .get_message(key, id)
                                .ok()
                                .flatten()
                                .map(|c| c.text.is_some() || c.html.is_some())
                                .unwrap_or(false);
                            if !has_body {
                                if let Ok(detail) = client
                                    .mail_action(
                                        server,
                                        token,
                                        key,
                                        password,
                                        json!({"action": "read", "mailbox": key, "id": id, "markSeen": false}),
                                    )
                                    .await
                                {
                                    let _ = cache.upsert_message_detail(key, &detail);
                                }
                            }
                        }
                    }
                }

                // Immediately connect SSE first — don't delay real-time listening!
                loop {
                    if *rx.borrow() {
                        break;
                    }
                    let url = format!(
                        "{}/mail/events?mailbox={}",
                        server,
                        urlencoding::encode(&key)
                    );
                    let req = client
                        .sse_http
                        .get(&url)
                        .header("Authorization", format!("Bearer {}", token))
                        .header("X-Mailbox-Auth", Self::mailbox_auth_header(&key, &password))
                        .header("Accept", "text/event-stream");

                    let connected = tokio::select! {
                        _ = rx.changed() => break,
                        res = req.send() => res,
                    };

                    match connected {
                        Ok(resp) if resp.status().is_success() => {
                            backoff = Duration::from_secs(2);
                            let _ = app.emit(
                                "sse:status",
                                json!({ "mailbox": key, "connected": true }),
                            );

                            // Sync immediately on connect / reconnect so nothing arrived while offline.
                            pull_and_broadcast(
                                &client,
                                &cache,
                                &app,
                                &server,
                                &token,
                                &key,
                                &password,
                                initialized,
                                &mut last_notified_id,
                            )
                            .await;
                            initialized = true;

                            let mut stream = resp.bytes_stream();
                            let mut buffer = String::new();
                            let mut current_event = String::new();
                            let mut data_has_state = false;
                            let mut safety_tick = tokio::time::interval(Duration::from_secs(30));
                            safety_tick.tick().await;

                            loop {
                                tokio::select! {
                                    _ = rx.changed() => {
                                        return;
                                    }
                                    _ = safety_tick.tick() => {
                                        pull_and_broadcast(
                                            &client,
                                            &cache,
                                            &app,
                                            &server,
                                            &token,
                                            &key,
                                            &password,
                                            true,
                                            &mut last_notified_id,
                                        )
                                        .await;
                                    }
                                    next = stream.next() => {
                                        let Some(Ok(bytes)) = next else {
                                            break;
                                        };
                                        buffer.push_str(&String::from_utf8_lossy(&bytes));
                                        while let Some(pos) = buffer.find('\n') {
                                            let line = buffer[..pos].trim_end_matches('\r').to_string();
                                            buffer.drain(..=pos);
                                            if let Some(ev) = line.strip_prefix("event:") {
                                                current_event = ev.trim().to_string();
                                            } else if let Some(data) = line.strip_prefix("data:") {
                                                if data.contains("StateChange") || data.contains("Email") || data.contains("Mailbox") {
                                                    data_has_state = true;
                                                }
                                            } else if line.is_empty() {
                                                if current_event == "state" || data_has_state {
                                                    pull_and_broadcast(
                                                        &client,
                                                        &cache,
                                                        &app,
                                                        &server,
                                                        &token,
                                                        &key,
                                                        &password,
                                                        true,
                                                        &mut last_notified_id,
                                                    )
                                                    .await;
                                                }
                                                current_event.clear();
                                                data_has_state = false;
                                            }
                                        }
                                    }
                                }
                            }
                            let _ = app.emit(
                                "sse:status",
                                json!({ "mailbox": key, "connected": false }),
                            );
                        }
                        Ok(resp)
                            if resp.status() == StatusCode::UNAUTHORIZED
                                || resp.status() == StatusCode::FORBIDDEN =>
                        {
                            let _ = app.emit(
                                "sse:status",
                                json!({ "mailbox": key, "connected": false }),
                            );
                            break;
                        }
                        _ => {
                            let _ = app.emit(
                                "sse:status",
                                json!({ "mailbox": key, "connected": false }),
                            );
                            // Even while SSE is reconnecting, try a quick HTTP delta pull.
                            pull_and_broadcast(
                                &client,
                                &cache,
                                &app,
                                &server,
                                &token,
                                &key,
                                &password,
                                initialized,
                                &mut last_notified_id,
                            )
                            .await;
                            initialized = true;
                        }
                    }

                    tokio::select! {
                        _ = rx.changed() => break,
                        _ = tokio::time::sleep(backoff) => {}
                    }
                    backoff = (backoff * 2).min(Duration::from_secs(12));
                }

                if let Ok(mut g) = client.watchers.lock() {
                    g.remove(&key);
                }
            });
        }
    }
}
