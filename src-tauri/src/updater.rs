use crate::client::ApiError;
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
#[cfg(target_os = "linux")]
use tauri_plugin_opener::OpenerExt;

const RELEASES_LATEST_API: &str =
    "https://api.github.com/repos/mailpines/desktop/releases/latest";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateInfo {
    pub version: String,
    #[serde(rename = "currentVersion")]
    pub current_version: String,
    #[serde(rename = "downloadUrl")]
    pub download_url: String,
    #[serde(rename = "releaseUrl")]
    pub release_url: String,
    pub size: u64,
    pub notes: String,
    #[serde(rename = "canSelfReplace")]
    pub can_self_replace: bool,
}

fn parse_semver(raw: &str) -> (u64, u64, u64) {
    let clean = raw.trim().trim_start_matches(['v', 'V']);
    let base = clean.split('-').next().unwrap_or(clean);
    let mut parts = base.split('.');
    let major = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    (major, minor, patch)
}

pub fn is_newer(remote: &str, current: &str) -> bool {
    parse_semver(remote) > parse_semver(current)
}

fn pick_platform_asset(assets: &[Value]) -> Option<(String, u64, bool)> {
    let find = |predicate: &dyn Fn(&str) -> bool| -> Option<(String, u64)> {
        for a in assets {
            let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("");
            if predicate(&name.to_lowercase()) {
                let url = a
                    .get("browser_download_url")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let size = a.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
                if !url.is_empty() {
                    return Some((url, size));
                }
            }
        }
        None
    };

    #[cfg(target_os = "windows")]
    {
        if let Some((u, s)) = find(&|n| n == "mailpines-windows-x64.exe") {
            return Some((u, s, true));
        }
        if let Some((u, s)) = find(&|n| n == "mailpines-setup.exe" || n.ends_with("-setup.exe")) {
            return Some((u, s, false));
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Some((u, s)) = find(&|n| n.ends_with(".dmg")) {
            return Some((u, s, false));
        }
    }

    #[cfg(target_os = "linux")]
    {
        let running_appimage = std::env::var("APPIMAGE").is_ok();
        if running_appimage {
            if let Some((u, s)) = find(&|n| n.ends_with(".appimage")) {
                return Some((u, s, true));
            }
        }
        if let Some((u, s)) = find(&|n| n.ends_with(".appimage") || n.ends_with(".deb")) {
            return Some((u, s, false));
        }
    }

    None
}

pub async fn check_latest_release() -> Result<Option<UpdateInfo>, ApiError> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let http = Client::builder()
        .user_agent(format!("MailPines Desktop/{}", current))
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| ApiError::new(500, e.to_string()))?;

    let resp = http
        .get(RELEASES_LATEST_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| ApiError::new(0, e.to_string()))?;

    if !resp.status().is_success() {
        return Ok(None);
    }

    let data: Value = resp
        .json()
        .await
        .map_err(|e| ApiError::new(500, e.to_string()))?;

    let tag = data
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if tag.is_empty() || !is_newer(&tag, &current) {
        return Ok(None);
    }

    let assets = data
        .get("assets")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let Some((download_url, size, can_self_replace)) = pick_platform_asset(&assets) else {
        return Ok(None);
    };

    let release_url = data
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("https://github.com/mailpines/desktop/releases/latest")
        .to_string();
    let notes = data
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .chars()
        .take(280)
        .collect();

    Ok(Some(UpdateInfo {
        version: tag,
        current_version: format!("v{}", current),
        download_url,
        release_url,
        size,
        notes,
        can_self_replace,
    }))
}

pub fn spawn_background_update_checker(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(4)).await;
        loop {
            if let Ok(Some(info)) = check_latest_release().await {
                let _ = app.emit("app:update-available", &info);
            }
            tokio::time::sleep(Duration::from_secs(1800)).await;
        }
    });
}

pub async fn download_and_apply_update(
    app: AppHandle,
    download_url: String,
    version: String,
) -> Result<(), ApiError> {
    if !download_url.starts_with("https://github.com/mailpines/desktop/")
        && !download_url.starts_with("https://objects.githubusercontent.com/")
    {
        return Err(ApiError::new(400, "Untrusted update download URL."));
    }

    let _ = app.emit(
        "app:update-progress",
        json!({ "stage": "downloading", "pct": 2, "downloaded": 0, "total": 0, "version": version }),
    );

    let http = Client::builder()
        .user_agent(format!("MailPines Desktop/{}", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| ApiError::new(500, e.to_string()))?;

    let resp = http
        .get(&download_url)
        .send()
        .await
        .map_err(|e| ApiError::new(0, format!("Download failed: {}", e)))?;

    if !resp.status().is_success() {
        return Err(ApiError::new(
            resp.status().as_u16(),
            "Could not download update from GitHub Releases.",
        ));
    }

    let total = resp.content_length().unwrap_or(0);
    let mut stream = resp.bytes_stream();
    let mut bytes = Vec::with_capacity(total.min(64 * 1024 * 1024) as usize);
    let mut last_pct: u64 = 0;

    while let Some(chunk) = stream.next().await {
        let data = chunk.map_err(|e| ApiError::new(0, format!("Download interrupted: {}", e)))?;
        bytes.extend_from_slice(&data);
        if total > 0 {
            let pct = ((bytes.len() as u64 * 100) / total).min(98);
            if pct > last_pct {
                last_pct = pct;
                let _ = app.emit(
                    "app:update-progress",
                    json!({
                        "stage": "downloading",
                        "pct": pct,
                        "downloaded": bytes.len(),
                        "total": total,
                        "version": version
                    }),
                );
            }
        }
    }

    if bytes.len() < 100_000 {
        return Err(ApiError::new(500, "Downloaded update file looks incomplete."));
    }

    let _ = app.emit(
        "app:update-progress",
        json!({ "stage": "installing", "pct": 99, "downloaded": bytes.len(), "total": bytes.len(), "version": version }),
    );

    #[cfg(target_os = "windows")]
    {
        if bytes.len() < 2 || bytes[0] != b'M' || bytes[1] != b'Z' {
            return Err(ApiError::new(500, "Invalid Windows executable signature."));
        }
        let current_exe = std::env::current_exe()
            .map_err(|e| ApiError::new(500, format!("Cannot locate app binary: {}", e)))?;

        if download_url.to_lowercase().ends_with("mailpines-windows-x64.exe") {
            let staged = current_exe.with_extension("exe.new");
            std::fs::write(&staged, &bytes).map_err(|e| {
                ApiError::new(
                    500,
                    format!("Cannot stage update beside current app: {}", e),
                )
            })?;

            let pid = std::process::id();
            let staged_str = staged.to_string_lossy().replace('\'', "''");
            let target_str = current_exe.to_string_lossy().replace('\'', "''");
            let script = format!(
                "try {{ Wait-Process -Id {pid} -Timeout 25 -ErrorAction SilentlyContinue }} catch {{}}; \
Start-Sleep -Milliseconds 350; \
Move-Item -Force -Path '{staged_str}' -Destination '{target_str}'; \
Start-Process -FilePath '{target_str}'"
            );

            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            std::process::Command::new("powershell.exe")
                .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| ApiError::new(500, format!("Failed to launch updater: {}", e)))?;

            app.exit(0);
            return Ok(());
        } else {
            // Fallback: run downloaded setup exe directly
            let tmp = std::env::temp_dir().join("MailPines-Setup.exe");
            std::fs::write(&tmp, &bytes)
                .map_err(|e| ApiError::new(500, format!("Cannot write installer: {}", e)))?;
            std::process::Command::new(&tmp)
                .spawn()
                .map_err(|e| ApiError::new(500, format!("Cannot launch installer: {}", e)))?;
            app.exit(0);
            return Ok(());
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Ok(appimage_path) = std::env::var("APPIMAGE") {
            let staged = format!("{}.new", appimage_path);
            std::fs::write(&staged, &bytes)
                .map_err(|e| ApiError::new(500, format!("Cannot write update: {}", e)))?;
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&staged, std::fs::Permissions::from_mode(0o755));
            std::fs::rename(&staged, &appimage_path)
                .map_err(|e| ApiError::new(500, format!("Cannot replace AppImage: {}", e)))?;
            let _ = std::process::Command::new(&appimage_path).spawn();
            app.exit(0);
            return Ok(());
        }
        let tmp = std::env::temp_dir().join(format!("MailPines-{}.deb", version));
        let _ = std::fs::write(&tmp, &bytes);
        let _ = app.opener().open_url(tmp.to_string_lossy().as_ref(), None::<&str>);
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        let tmp = std::env::temp_dir().join(format!("MailPines-{}.dmg", version));
        std::fs::write(&tmp, &bytes)
            .map_err(|e| ApiError::new(500, format!("Cannot write DMG: {}", e)))?;
        let _ = std::process::Command::new("open").arg(&tmp).spawn();
        app.exit(0);
        return Ok(());
    }
}
