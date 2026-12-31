#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use futures_util::StreamExt;
use reqwest::Client;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const RELEASES_LATEST_API: &str =
    "https://api.github.com/repos/mailpines/desktop/releases/latest";
const FALLBACK_EXE_URL: &str =
    "https://github.com/mailpines/desktop/releases/latest/download/MailPines-windows-x64.exe";

fn emit_progress(
    app: &AppHandle,
    stage: &str,
    label: &str,
    pct: u64,
    downloaded: u64,
    total: u64,
    version: &str,
) {
    let _ = app.emit(
        "install:progress",
        json!({
            "stage": stage,
            "label": label,
            "pct": pct,
            "downloaded": downloaded,
            "total": total,
            "version": version
        }),
    );
}

async fn resolve_download(http: &Client) -> (String, String, u64) {
    if let Ok(resp) = http
        .get(RELEASES_LATEST_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(data) = resp.json::<Value>().await {
                let tag = data
                    .get("tag_name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("latest")
                    .to_string();
                if let Some(assets) = data.get("assets").and_then(|v| v.as_array()) {
                    for asset in assets {
                        let name = asset
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_lowercase();
                        if name == "mailpines-windows-x64.exe" {
                            if let Some(url) =
                                asset.get("browser_download_url").and_then(|v| v.as_str())
                            {
                                let size = asset.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
                                return (tag, url.to_string(), size);
                            }
                        }
                    }
                }
            }
        }
    }
    ("latest".to_string(), FALLBACK_EXE_URL.to_string(), 0)
}

#[tauri::command]
async fn start_install(app: AppHandle) -> Result<(), String> {
    emit_progress(
        &app,
        "checking",
        "Checking latest MailPines release…",
        6,
        0,
        0,
        "",
    );

    let http = Client::builder()
        .user_agent("MailPines-Setup/0.2.0")
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| e.to_string())?;

    let (version, url, expected_size) = resolve_download(&http).await;

    emit_progress(
        &app,
        "downloading",
        &format!("Downloading MailPines {}…", version),
        12,
        0,
        expected_size,
        &version,
    );

    let resp = http
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Could not reach GitHub Releases: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Download failed with status {}. Check your internet connection.",
            resp.status()
        ));
    }

    let total = resp.content_length().unwrap_or(expected_size);
    let mut stream = resp.bytes_stream();
    let mut bytes = Vec::with_capacity(total.min(64 * 1024 * 1024) as usize);
    let mut last_pct: u64 = 12;

    while let Some(chunk) = stream.next().await {
        let data = chunk.map_err(|e| format!("Download interrupted: {}", e))?;
        bytes.extend_from_slice(&data);
        if total > 0 {
            let pct = 12 + ((bytes.len() as u64 * 72) / total).min(72);
            if pct > last_pct {
                last_pct = pct;
                emit_progress(
                    &app,
                    "downloading",
                    &format!("Downloading MailPines {}…", version),
                    pct,
                    bytes.len() as u64,
                    total,
                    &version,
                );
            }
        }
    }

    if bytes.len() < 100_000 || bytes[0] != b'M' || bytes[1] != b'Z' {
        return Err("Downloaded binary verification failed. Please retry.".to_string());
    }

    emit_progress(
        &app,
        "installing",
        "Installing & setting up shortcuts…",
        88,
        bytes.len() as u64,
        bytes.len() as u64,
        &version,
    );

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let local_app_data = std::env::var("LOCALAPPDATA")
            .map_err(|_| "Could not resolve LOCALAPPDATA directory.".to_string())?;
        let install_dir = PathBuf::from(&local_app_data).join("MailPines");
        std::fs::create_dir_all(&install_dir)
            .map_err(|e| format!("Could not create install folder: {}", e))?;

        let target_exe = install_dir.join("MailPines.exe");
        let staged_exe = install_dir.join("MailPines.exe.tmp");

        // Close any existing MailPines.exe instance cleanly so upgrade never hits file lock.
        let _ = std::process::Command::new("taskkill.exe")
            .args(["/IM", "MailPines.exe", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        tokio::time::sleep(Duration::from_millis(250)).await;

        std::fs::write(&staged_exe, &bytes)
            .map_err(|e| format!("Could not write app binary: {}", e))?;
        std::fs::rename(&staged_exe, &target_exe)
            .map_err(|e| format!("Could not finalize MailPines.exe: {}", e))?;

        emit_progress(
            &app,
            "installing",
            "Creating Start Menu & Desktop shortcuts…",
            94,
            bytes.len() as u64,
            bytes.len() as u64,
            &version,
        );

        let exe_escaped = target_exe.to_string_lossy().replace('\'', "''");
        let dir_escaped = install_dir.to_string_lossy().replace('\'', "''");
        let ver_clean = version.trim_start_matches('v').replace('\'', "");
        let size_kb = (bytes.len() / 1024).max(1024);

        let ps = format!(
            "$ws = New-Object -ComObject WScript.Shell; \
$startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'MailPines.lnk'; \
$s1 = $ws.CreateShortcut($startMenu); \
$s1.TargetPath = '{exe_escaped}'; \
$s1.WorkingDirectory = '{dir_escaped}'; \
$s1.IconLocation = '{exe_escaped},0'; \
$s1.Description = 'MailPines Desktop'; \
$s1.Save(); \
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'MailPines.lnk'; \
$s2 = $ws.CreateShortcut($desktop); \
$s2.TargetPath = '{exe_escaped}'; \
$s2.WorkingDirectory = '{dir_escaped}'; \
$s2.IconLocation = '{exe_escaped},0'; \
$s2.Description = 'MailPines Desktop'; \
$s2.Save(); \
$reg = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MailPines'; \
New-Item -Path $reg -Force | Out-Null; \
Set-ItemProperty -Path $reg -Name 'DisplayName' -Value 'MailPines'; \
Set-ItemProperty -Path $reg -Name 'Publisher' -Value 'MailPines'; \
Set-ItemProperty -Path $reg -Name 'DisplayVersion' -Value '{ver_clean}'; \
Set-ItemProperty -Path $reg -Name 'DisplayIcon' -Value '{exe_escaped}'; \
Set-ItemProperty -Path $reg -Name 'InstallLocation' -Value '{dir_escaped}'; \
Set-ItemProperty -Path $reg -Name 'EstimatedSize' -Value {size_kb} -Type DWord; \
Set-ItemProperty -Path $reg -Name 'UninstallString' -Value 'powershell -NoProfile -WindowStyle Hidden -Command \"Stop-Process -Name MailPines -Force -ErrorAction SilentlyContinue; Remove-Item -Recurse -Force ''{dir_escaped}''; Remove-Item -Force ''$startMenu'',''$desktop'' -ErrorAction SilentlyContinue; Remove-Item -Path ''HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MailPines'' -Force\"'"
        );

        let _ = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &ps])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        emit_progress(
            &app,
            "done",
            "Ready! Opening MailPines…",
            100,
            bytes.len() as u64,
            bytes.len() as u64,
            &version,
        );

        tokio::time::sleep(Duration::from_millis(650)).await;

        let _ = std::process::Command::new(&target_exe)
            .current_dir(&install_dir)
            .spawn();

        tokio::time::sleep(Duration::from_millis(250)).await;
        app.exit(0);
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = bytes;
        let _ = PathBuf::new();
        return Err("MailPines Setup is for Windows.".to_string());
    }

    Ok(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![start_install])
        .run(tauri::generate_context!())
        .expect("error running MailPines Setup");
}
