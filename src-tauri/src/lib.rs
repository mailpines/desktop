mod cache;
mod client;
mod vault;

use base64::Engine as _;
use cache::{CachedFolder, CachedMessage, MailCache};
use client::{ApiError, MailClient};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State};
use vault::Vault;

pub struct AppState {
    pub vault: Vault,
    pub cache: MailCache,
    pub client: Arc<MailClient>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SessionInfo {
    pub server: String,
    #[serde(rename = "authenticated")]
    pub authenticated: bool,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct CachedListResult {
    pub folders: Vec<CachedFolder>,
    pub messages: Vec<CachedMessage>,
}

fn require_session(state: &AppState) -> Result<(String, String), ApiError> {
    state
        .vault
        .get_session()
        .map(|s| (s.server, s.token))
        .ok_or_else(|| ApiError::new(401, "Sign in to your MailPines workspace."))
}

#[tauri::command]
async fn get_session(state: State<'_, AppState>) -> Result<SessionInfo, ApiError> {
    if let Some(s) = state.vault.get_session() {
        Ok(SessionInfo {
            server: s.server,
            authenticated: true,
        })
    } else {
        Ok(SessionInfo {
            server: "https://mailpines.trqsh.uz".to_string(),
            authenticated: false,
        })
    }
}

#[tauri::command]
async fn desktop_login(
    state: State<'_, AppState>,
    server: String,
    email: String,
    password: String,
    code: Option<String>,
) -> Result<Value, ApiError> {
    let base = MailClient::normalize_server(&server)?;
    let res = state
        .client
        .login(&base, &email, &password, code.as_deref())
        .await?;
    state
        .vault
        .save_session(base.clone(), res.token.clone())
        .map_err(|e| ApiError::new(500, format!("Keychain error: {}", e)))?;
    state.client.get_json(&base, &res.token, "/api/state").await
}

#[tauri::command]
async fn desktop_logout(state: State<'_, AppState>) -> Result<(), ApiError> {
    state.client.stop_all_watchers();
    if let Some(sess) = state.vault.get_session() {
        state.client.logout(&sess.server, &sess.token).await;
    }
    state.vault.clear_session();
    state.vault.clear_mailboxes(&[]);
    let _ = state.cache.clear_all();
    Ok(())
}

#[tauri::command]
async fn get_workspace_state(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, ApiError> {
    let (server, token) = require_session(&state)?;
    let val = state.client.get_json(&server, &token, "/api/state").await?;
    if val.get("user").map(|u| u.is_null()).unwrap_or(true) {
        state.vault.clear_session();
        state.client.stop_all_watchers();
        return Err(ApiError::new(401, "Session expired. Sign in again."));
    }

    // Automatically start background SSE watchers for every mailbox already
    // unlocked in OS Keychain.
    if let Some(addrs) = val.get("addresses").and_then(|v| v.as_array()) {
        for item in addrs {
            let is_mailbox = item.get("target").map(|t| t.is_null()).unwrap_or(true);
            let ready = item.get("ready").and_then(|r| r.as_bool()).unwrap_or(false);
            if is_mailbox && ready {
                if let Some(email) = item.get("address").and_then(|a| a.as_str()) {
                    if let Some(pw) = state.vault.get_mailbox_password(email) {
                        state.client.ensure_sse_watcher(
                            app.clone(),
                            server.clone(),
                            token.clone(),
                            email.to_string(),
                            pw,
                        );
                    }
                }
            }
        }
    }
    Ok(val)
}

#[tauri::command]
async fn list_unlocked_mailboxes(
    state: State<'_, AppState>,
    mailboxes: Vec<String>,
) -> Result<Vec<String>, ApiError> {
    let mut out = Vec::new();
    for mb in mailboxes {
        if state.vault.get_mailbox_password(&mb).is_some() {
            out.push(mb.trim().to_lowercase());
        }
    }
    Ok(out)
}

#[tauri::command]
async fn unlock_mailbox(
    app: AppHandle,
    state: State<'_, AppState>,
    mailbox: String,
    password: String,
) -> Result<Value, ApiError> {
    let (server, token) = require_session(&state)?;
    let mb = mailbox.trim().to_lowercase();
    let res = state
        .client
        .mail_action(
            &server,
            &token,
            &mb,
            &password,
            json!({ "action": "list", "folder": "inbox", "offset": 0, "mailbox": mb }),
        )
        .await?;
    state
        .vault
        .save_mailbox_password(&mb, &password)
        .map_err(|e| ApiError::new(500, format!("Keychain error: {}", e)))?;
    if let Some(folders) = res.get("folders").and_then(|v| v.as_array()) {
        let _ = state.cache.upsert_folders(&mb, folders);
    }
    if let Some(messages) = res.get("messages").and_then(|v| v.as_array()) {
        let _ = state.cache.upsert_messages(&mb, messages);
    }
    state
        .client
        .ensure_sse_watcher(app, server, token, mb, password);
    Ok(res)
}

#[tauri::command]
async fn lock_mailbox(state: State<'_, AppState>, mailbox: String) -> Result<(), ApiError> {
    state.client.stop_watcher(&mailbox);
    state.vault.remove_mailbox_password(&mailbox);
    Ok(())
}

#[tauri::command]
async fn get_cached_mail(
    state: State<'_, AppState>,
    mailbox: Option<String>,
    folder: String,
) -> Result<CachedListResult, ApiError> {
    let mb_ref = mailbox.as_deref().filter(|s| !s.is_empty() && *s != "__unified__");
    let folders = state
        .cache
        .get_folders(mb_ref)
        .map_err(|e| ApiError::new(500, e))?;
    let messages = state
        .cache
        .list_messages(mb_ref, &folder, 120)
        .map_err(|e| ApiError::new(500, e))?;
    Ok(CachedListResult { folders, messages })
}

#[tauri::command]
async fn search_cached_mail(
    state: State<'_, AppState>,
    mailbox: Option<String>,
    query: String,
) -> Result<Vec<CachedMessage>, ApiError> {
    let mb_ref = mailbox.as_deref().filter(|s| !s.is_empty() && *s != "__unified__");
    state
        .cache
        .search_fts(mb_ref, &query, 80)
        .map_err(|e| ApiError::new(500, e))
}

#[tauri::command]
async fn get_cached_message(
    state: State<'_, AppState>,
    mailbox: String,
    id: String,
) -> Result<Option<CachedMessage>, ApiError> {
    state
        .cache
        .get_message(&mailbox.trim().to_lowercase(), &id)
        .map_err(|e| ApiError::new(500, e))
}

#[tauri::command]
async fn mail_list(
    state: State<'_, AppState>,
    mailbox: String,
    folder: String,
    search: Option<String>,
    offset: Option<i64>,
) -> Result<Value, ApiError> {
    let (server, token) = require_session(&state)?;
    let mb = mailbox.trim().to_lowercase();
    let password = state
        .vault
        .get_mailbox_password(&mb)
        .ok_or_else(|| ApiError::new(401, "Unlock this mailbox to view messages."))?;
    let res = state
        .client
        .mail_action(
            &server,
            &token,
            &mb,
            &password,
            json!({
                "action": "list",
                "mailbox": mb,
                "folder": folder,
                "search": search.unwrap_or_default(),
                "offset": offset.unwrap_or(0),
            }),
        )
        .await?;
    if let Some(folders) = res.get("folders").and_then(|v| v.as_array()) {
        let _ = state.cache.upsert_folders(&mb, folders);
    }
    if let Some(messages) = res.get("messages").and_then(|v| v.as_array()) {
        let _ = state.cache.upsert_messages(&mb, messages);
    }
    Ok(res)
}

#[tauri::command]
async fn mail_read(
    state: State<'_, AppState>,
    mailbox: String,
    id: String,
    mark_seen: bool,
) -> Result<Value, ApiError> {
    let (server, token) = require_session(&state)?;
    let mb = mailbox.trim().to_lowercase();
    let password = state
        .vault
        .get_mailbox_password(&mb)
        .ok_or_else(|| ApiError::new(401, "Unlock this mailbox to read messages."))?;
    let res = state
        .client
        .mail_action(
            &server,
            &token,
            &mb,
            &password,
            json!({
                "action": "read",
                "mailbox": mb,
                "id": id,
                "markSeen": mark_seen,
            }),
        )
        .await?;
    let _ = state.cache.upsert_message_detail(&mb, &res);
    Ok(res)
}

#[tauri::command]
async fn mail_mutate(
    state: State<'_, AppState>,
    mailbox: String,
    action: String,
    id: String,
    folder: Option<String>,
    value: Option<bool>,
) -> Result<Value, ApiError> {
    let (server, token) = require_session(&state)?;
    let mb = mailbox.trim().to_lowercase();
    let password = state
        .vault
        .get_mailbox_password(&mb)
        .ok_or_else(|| ApiError::new(401, "Unlock this mailbox first."))?;

    // Optimistically update SQLite cache so instant reload reflects the action.
    match action.as_str() {
        "star" | "seen" => {
            let _ = state
                .cache
                .update_flag(&mb, &id, &action, value.unwrap_or(false));
        }
        "move" => {
            if let Some(f) = folder.as_deref() {
                let _ = state.cache.update_folder(&mb, &id, f);
            }
        }
        _ => {}
    }

    let mut payload = json!({
        "action": action,
        "mailbox": mb,
        "id": id,
    });
    if let Some(f) = folder {
        payload["folder"] = json!(f);
    }
    if let Some(v) = value {
        payload["value"] = json!(v);
    }
    state
        .client
        .mail_action(&server, &token, &mb, &password, payload)
        .await
}

#[tauri::command]
async fn mail_compose(
    state: State<'_, AppState>,
    mailbox: String,
    action: String,
    from: String,
    to: String,
    subject: String,
    body: String,
    html: Option<String>,
    reply: Option<String>,
    file_name: Option<String>,
    data: Option<String>,
) -> Result<Value, ApiError> {
    let (server, token) = require_session(&state)?;
    let mb = mailbox.trim().to_lowercase();
    let password = state
        .vault
        .get_mailbox_password(&mb)
        .ok_or_else(|| ApiError::new(401, "Unlock this mailbox first."))?;
    let mut payload = json!({
        "action": action,
        "mailbox": mb,
        "from": from,
        "to": to,
        "subject": subject,
        "body": body,
    });
    if let Some(h) = html {
        if !h.trim().is_empty() {
            payload["html"] = json!(h);
        }
    }
    if let Some(r) = reply {
        if !r.trim().is_empty() {
            payload["reply"] = json!(r);
        }
    }
    if let (Some(fnm), Some(b64)) = (file_name, data) {
        if !fnm.is_empty() && !b64.is_empty() {
            payload["fileName"] = json!(fnm);
            payload["data"] = json!(b64);
        }
    }
    state
        .client
        .mail_action(&server, &token, &mb, &password, payload)
        .await
}

#[tauri::command]
async fn mail_download_base64(
    state: State<'_, AppState>,
    mailbox: String,
    blob: String,
    file_name: String,
) -> Result<String, ApiError> {
    let (server, token) = require_session(&state)?;
    let mb = mailbox.trim().to_lowercase();
    let password = state
        .vault
        .get_mailbox_password(&mb)
        .ok_or_else(|| ApiError::new(401, "Unlock this mailbox first."))?;
    let bytes = state
        .client
        .download_attachment(&server, &token, &mb, &password, &blob, &file_name)
        .await?;
    Ok(base64::engine::general_purpose::STANDARD.encode(&bytes))
}

#[tauri::command]
async fn save_attachment_to_path(
    state: State<'_, AppState>,
    mailbox: String,
    blob: String,
    file_name: String,
    dest_path: String,
) -> Result<(), ApiError> {
    let (server, token) = require_session(&state)?;
    let mb = mailbox.trim().to_lowercase();
    let password = state
        .vault
        .get_mailbox_password(&mb)
        .ok_or_else(|| ApiError::new(401, "Unlock this mailbox first."))?;
    let bytes = state
        .client
        .download_attachment(&server, &token, &mb, &password, &blob, &file_name)
        .await?;
    std::fs::write(&dest_path, &bytes)
        .map_err(|e| ApiError::new(500, format!("Could not save file: {}", e)))
}

#[tauri::command]
async fn workspace_api(
    state: State<'_, AppState>,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, ApiError> {
    let (server, token) = require_session(&state)?;
    if !path.starts_with("/api/") {
        return Err(ApiError::new(400, "Invalid API path."));
    }
    if method.eq_ignore_ascii_case("GET") {
        state.client.get_json(&server, &token, &path).await
    } else {
        state
            .client
            .post_json(&server, &token, &path, body.unwrap_or_else(|| json!({})))
            .await
    }
}

#[tauri::command]
async fn update_tray_unread(app: AppHandle, unread: i64) -> Result<(), ApiError> {
    if let Some(tray) = app.tray_by_id("main-tray") {
        let tip = if unread > 0 {
            format!("MailPines — {} unread", unread)
        } else {
            "MailPines — All caught up".to_string()
        };
        let _ = tray.set_tooltip(Some(tip));
    }
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data dir");
            let cache = MailCache::open(&data_dir.join("mailpines_cache.db"))
                .expect("failed to initialize local SQLite cache");
            app.manage(AppState {
                vault: Vault::new(),
                cache,
                client: Arc::new(MailClient::new()),
            });

            // Build native System Tray with quick open, compose, and quit actions.
            let open_item = MenuItem::with_id(app, "open", "Open MailPines", true, None::<&str>)?;
            let compose_item =
                MenuItem::with_id(app, "compose", "Compose New Email", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit MailPines", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &compose_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("MailPines")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                    "compose" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                            let _ = app.emit("tray:compose", ());
                        }
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(win) = tray.app_handle().get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _ = tray_builder.build(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_session,
            desktop_login,
            desktop_logout,
            get_workspace_state,
            list_unlocked_mailboxes,
            unlock_mailbox,
            lock_mailbox,
            get_cached_mail,
            search_cached_mail,
            get_cached_message,
            mail_list,
            mail_read,
            mail_mutate,
            mail_compose,
            mail_download_base64,
            save_attachment_to_path,
            workspace_api,
            update_tray_unread,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MailPines Desktop");
}
