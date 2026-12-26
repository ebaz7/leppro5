#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

mod server;

use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{Manager, WindowBuilder, WindowUrl};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct ClientConfig {
    pub role: String, // "Standalone", "Server", "Client"
    pub local_server_url: String,
    pub server_url: String,
    pub port: u16,
    pub update_url: String,
}

const DEFAULT_SERVER_URL: &str = "https://dlkam.ir";

impl Default for ClientConfig {
    fn default() -> Self {
        Self {
            role: "Client".to_string(),
            local_server_url: "".to_string(),
            server_url: DEFAULT_SERVER_URL.to_string(),
            port: 8080,
            update_url: "".to_string(),
        }
    }
}

#[derive(Serialize, Deserialize, Debug)]
struct TauriUpdateManifest {
    version: Option<String>,
    notes: Option<String>,
    pub_date: Option<String>,
    platforms: Option<serde_json::Map<String, serde_json::Value>>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct UpdateCheckResult {
    pub has_update: bool,
    pub current_version: String,
    pub latest_version: String,
    pub download_url: String,
    pub release_notes: String,
    pub error: Option<String>,
}

#[tauri::command]
fn get_client_config(handle: tauri::AppHandle) -> ClientConfig {
    get_or_create_config(&handle)
}

#[tauri::command]
fn save_client_config(handle: tauri::AppHandle, config: ClientConfig) -> Result<(), String> {
    let config_dir = handle
        .path_resolver()
        .app_config_dir()
        .unwrap_or_else(|| PathBuf::from("."));

    fs::create_dir_all(&config_dir).map_err(|e| e.to_string())?;
    let config_file = config_dir.join("config.json");

    let mut file = File::create(config_file).map_err(|e| e.to_string())?;
    let json_data = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    file.write_all(json_data.as_bytes())
        .map_err(|e| e.to_string())?;

    if config.role == "Server" {
        let port = config.port;
        tauri::async_runtime::spawn(async move {
            let _ = server::start_embedded_server(port, None).await;
        });
    }

    Ok(())
}

#[tauri::command]
async fn start_server_cmd(port: Option<u16>) -> Result<String, String> {
    let target_port = port.unwrap_or(8080);
    server::start_embedded_server(target_port, None).await?;
    Ok(format!("Embedded server started on 0.0.0.0:{}", target_port))
}

fn get_desktop_app_files_dir(handle: &tauri::AppHandle) -> PathBuf {
    let base = tauri::api::path::download_dir()
        .or_else(tauri::api::path::document_dir)
        .or_else(|| handle.path_resolver().app_local_data_dir())
        .or_else(|| handle.path_resolver().app_config_dir())
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Dlkam");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn get_legacy_desktop_app_files_dir(handle: &tauri::AppHandle) -> PathBuf {
    let base = handle
        .path_resolver()
        .app_local_data_dir()
        .or_else(|| handle.path_resolver().app_config_dir())
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("DlkamFiles")
}

fn find_desktop_file_in_known_dirs(handle: &tauri::AppHandle, safe_name: &str) -> Option<PathBuf> {
    let primary = get_desktop_app_files_dir(handle).join(safe_name);
    if let Ok(meta) = fs::metadata(&primary) {
        if meta.is_file() && meta.len() > 0 {
            return Some(primary);
        }
    }
    let legacy = get_legacy_desktop_app_files_dir(handle).join(safe_name);
    if let Ok(meta) = fs::metadata(&legacy) {
        if meta.is_file() && meta.len() > 0 {
            return Some(legacy);
        }
    }
    None
}

fn get_unique_desktop_export_path(dir: &PathBuf, safe_name: &str) -> PathBuf {
    let direct = dir.join(safe_name);
    if !direct.exists() {
        return direct;
    }
    let path = std::path::Path::new(safe_name);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let ext = path.extension().and_then(|e| e.to_str());
    for i in 1..1000 {
        let candidate_name = match ext {
            Some(e) if !e.is_empty() => format!("{} ({}).{}", stem, i, e),
            _ => format!("{} ({})", stem, i),
        };
        let candidate = dir.join(candidate_name);
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(format!("{}_{}", stem, std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)))
}

fn sanitize_desktop_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "file_download".to_string()
    } else {
        trimmed.to_string()
    }
}

fn escape_xml_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

#[tauri::command]
fn focus_main_window(handle: tauri::AppHandle) -> Result<bool, String> {
    if let Some(win) = handle.get_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        let _ = win.request_user_attention(None);
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
fn clear_tauri_attention(handle: tauri::AppHandle) -> Result<bool, String> {
    if let Some(win) = handle.get_window("main") {
        let _ = win.request_user_attention(None);
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
fn open_microphone_settings() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        if std::process::Command::new("explorer")
            .arg("ms-settings:privacy-microphone")
            .spawn()
            .is_ok()
        {
            return Ok(true);
        }
        if std::process::Command::new("cmd")
            .args(["/C", "start", "", "ms-settings:privacy-microphone"])
            .spawn()
            .is_ok()
        {
            return Ok(true);
        }
        return Ok(false);
    }

    #[cfg(target_os = "macos")]
    {
        if std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
            .spawn()
            .is_ok()
        {
            return Ok(true);
        }
        return Ok(false);
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        Ok(false)
    }
}

#[tauri::command]
fn show_native_notification(
    handle: tauri::AppHandle,
    title: String,
    body: String,
    _url: Option<String>,
    _id: Option<String>,
    _tab: Option<String>,
    _notif_type: Option<String>,
    show_toast: Option<bool>,
) -> Result<bool, String> {
    if let Some(win) = handle.get_window("main") {
        let is_focused = win.is_focused().unwrap_or(false);
        let is_minimized = win.is_minimized().unwrap_or(false);
        if !is_focused || is_minimized {
            let _ = win.request_user_attention(Some(tauri::UserAttentionType::Informational));
        }
    }

    #[cfg(target_os = "windows")]
    {
        if show_toast.unwrap_or(true) {
            let safe_title = escape_xml_text(if title.trim().is_empty() { "سامانه دلکام" } else { title.trim() });
            let safe_body = escape_xml_text(body.trim());
            std::thread::spawn(move || {
                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x08000000;
                let ps_title = safe_title.replace('\'', "''");
                let ps_body = safe_body.replace('\'', "''");
                let ps_script = format!(
                    "$ErrorActionPreference='SilentlyContinue'; \
                     $aumid='ir.dlkam.desktop.app'; \
                     $regPath='HKCU:\\Software\\Classes\\AppUserModelId\\' + $aumid; \
                     if(-not (Test-Path $regPath)){{ New-Item -Path $regPath -Force | Out-Null; New-ItemProperty -Path $regPath -Name 'DisplayName' -Value 'Dlkam' -PropertyType String -Force | Out-Null }}; \
                     [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; \
                     [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null; \
                     $xmlStr='<toast><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text></binding></visual></toast>'; \
                     $doc=New-Object Windows.Data.Xml.Dom.XmlDocument; \
                     $doc.LoadXml($xmlStr); \
                     $toast=[Windows.UI.Notifications.ToastNotification]::new($doc); \
                     [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid).Show($toast);",
                    ps_title,
                    ps_body
                );
                if let Ok(mut child) = std::process::Command::new("powershell")
                    .args([
                        "-NoProfile",
                        "-NonInteractive",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-WindowStyle",
                        "Hidden",
                        "-Command",
                        &ps_script,
                    ])
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()
                {
                    let _ = child.wait();
                }
            });
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (title, body, show_toast);
    }

    Ok(true)
}

#[tauri::command]
fn get_app_version(handle: tauri::AppHandle) -> String {
    handle.package_info().version.to_string()
}

#[tauri::command]
fn delete_local_file(handle: tauri::AppHandle, file_name: String) -> bool {
    let safe_name = sanitize_desktop_filename(&file_name);
    let mut removed = false;
    let target = get_desktop_app_files_dir(&handle).join(&safe_name);
    if target.exists() && fs::remove_file(&target).is_ok() {
        removed = true;
    }
    let legacy = get_legacy_desktop_app_files_dir(&handle).join(&safe_name);
    if legacy.exists() && fs::remove_file(&legacy).is_ok() {
        removed = true;
    }
    removed
}

#[tauri::command]
fn check_local_file_exists(handle: tauri::AppHandle, file_name: String) -> bool {
    let safe_name = sanitize_desktop_filename(&file_name);
    find_desktop_file_in_known_dirs(&handle, &safe_name).is_some()
}

fn is_path_confined_in_allowed_dirs(handle: &tauri::AppHandle, target: &PathBuf) -> bool {
    let Ok(canon_target) = fs::canonicalize(target) else {
        return false;
    };
    let mut allowed_roots = vec![
        get_desktop_app_files_dir(handle),
        get_legacy_desktop_app_files_dir(handle),
    ];
    if let Some(dl) = tauri::api::path::download_dir() {
        allowed_roots.push(dl);
    }
    allowed_roots.into_iter().any(|root| {
        if let Ok(canon_root) = fs::canonicalize(&root) {
            canon_target.starts_with(&canon_root)
        } else {
            false
        }
    })
}

fn is_forbidden_script_extension(lower_name: &str) -> bool {
    [
        ".ps1", ".bat", ".cmd", ".vbs", ".js", ".mjs", ".cjs",
        ".hta", ".wsf", ".vbe", ".reg", ".sh", ".py"
    ]
    .iter()
    .any(|ext| lower_name.ends_with(ext))
}

const INSTALLER_LAUNCH_COOLDOWN_MS: u64 = 20_000;
static INSTALLER_LAUNCH_IN_FLIGHT: AtomicBool = AtomicBool::new(false);
static LAST_INSTALLER_LAUNCH_MS: AtomicU64 = AtomicU64::new(0);
static INSTALLER_DOWNLOAD_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

fn current_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

struct AtomicFlagGuard(&'static AtomicBool);
impl Drop for AtomicFlagGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn bytes_to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn hex_to_bytes(hex: &str) -> Result<Vec<u8>, String> {
    let clean = hex.trim();
    if clean.len() % 2 != 0 {
        return Err("INVALID_HEX_LENGTH".to_string());
    }
    let mut out = Vec::with_capacity(clean.len() / 2);
    let raw = clean.as_bytes();
    let mut i = 0;
    while i < raw.len() {
        let hi = (raw[i] as char)
            .to_digit(16)
            .ok_or_else(|| "INVALID_HEX_CHAR".to_string())?;
        let lo = (raw[i + 1] as char)
            .to_digit(16)
            .ok_or_else(|| "INVALID_HEX_CHAR".to_string())?;
        out.push(((hi << 4) | lo) as u8);
        i += 2;
    }
    Ok(out)
}

const DPAPI_PREFIX: &str = "enc:dpapi:v1:";
const DPAPI_ENTROPY: &[u8] = b"dlkam-tauri-dpapi-v1";

#[tauri::command]
fn encrypt_secret(plain: String) -> Result<String, String> {
    if plain.is_empty() {
        return Ok(String::new());
    }
    if plain.len() > 4096 {
        return Err("SECRET_TOO_LONG".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        #[repr(C)]
        struct DataBlob {
            cb_data: u32,
            pb_data: *mut u8,
        }

        #[link(name = "crypt32")]
        extern "system" {
            fn CryptProtectData(
                p_data_in: *const DataBlob,
                sz_data_descr: *const u16,
                p_optional_entropy: *const DataBlob,
                pv_reserved: *mut std::ffi::c_void,
                p_prompt_struct: *mut std::ffi::c_void,
                dw_flags: u32,
                p_data_out: *mut DataBlob,
            ) -> i32;
        }

        #[link(name = "kernel32")]
        extern "system" {
            fn LocalFree(h_mem: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
        }

        const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

        let plain_bytes = plain.as_bytes();
        let in_blob = DataBlob {
            cb_data: plain_bytes.len() as u32,
            pb_data: plain_bytes.as_ptr() as *mut u8,
        };
        let entropy_blob = DataBlob {
            cb_data: DPAPI_ENTROPY.len() as u32,
            pb_data: DPAPI_ENTROPY.as_ptr() as *mut u8,
        };
        let mut out_blob = DataBlob {
            cb_data: 0,
            pb_data: std::ptr::null_mut(),
        };

        let ok = unsafe {
            CryptProtectData(
                &in_blob,
                std::ptr::null(),
                &entropy_blob,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };

        if ok == 0 || out_blob.pb_data.is_null() || out_blob.cb_data == 0 {
            if !out_blob.pb_data.is_null() {
                unsafe {
                    LocalFree(out_blob.pb_data as *mut std::ffi::c_void);
                }
            }
            return Err("DPAPI_ENCRYPT_FAILED".to_string());
        }

        let encrypted = unsafe {
            let slice = std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_data as usize);
            let copied = slice.to_vec();
            LocalFree(out_blob.pb_data as *mut std::ffi::c_void);
            copied
        };

        return Ok(format!("{}{}", DPAPI_PREFIX, bytes_to_hex(&encrypted)));
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err("DPAPI_UNSUPPORTED_PLATFORM".to_string())
    }
}

#[tauri::command]
fn decrypt_secret(cipher: String) -> Result<String, String> {
    if cipher.is_empty() {
        return Ok(String::new());
    }
    let hex_part = cipher
        .strip_prefix(DPAPI_PREFIX)
        .ok_or_else(|| "INVALID_CIPHER_PREFIX".to_string())?;
    let cipher_bytes = hex_to_bytes(hex_part)?;
    if cipher_bytes.is_empty() {
        return Ok(String::new());
    }

    #[cfg(target_os = "windows")]
    {
        #[repr(C)]
        struct DataBlob {
            cb_data: u32,
            pb_data: *mut u8,
        }

        #[link(name = "crypt32")]
        extern "system" {
            fn CryptUnprotectData(
                p_data_in: *const DataBlob,
                ppsz_data_descr: *mut *mut u16,
                p_optional_entropy: *const DataBlob,
                pv_reserved: *mut std::ffi::c_void,
                p_prompt_struct: *mut std::ffi::c_void,
                dw_flags: u32,
                p_data_out: *mut DataBlob,
            ) -> i32;
        }

        #[link(name = "kernel32")]
        extern "system" {
            fn LocalFree(h_mem: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
        }

        const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

        let in_blob = DataBlob {
            cb_data: cipher_bytes.len() as u32,
            pb_data: cipher_bytes.as_ptr() as *mut u8,
        };
        let entropy_blob = DataBlob {
            cb_data: DPAPI_ENTROPY.len() as u32,
            pb_data: DPAPI_ENTROPY.as_ptr() as *mut u8,
        };
        let mut out_blob = DataBlob {
            cb_data: 0,
            pb_data: std::ptr::null_mut(),
        };

        let ok = unsafe {
            CryptUnprotectData(
                &in_blob,
                std::ptr::null_mut(),
                &entropy_blob,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };

        if ok == 0 || out_blob.pb_data.is_null() {
            if !out_blob.pb_data.is_null() {
                unsafe {
                    LocalFree(out_blob.pb_data as *mut std::ffi::c_void);
                }
            }
            return Err("DPAPI_DECRYPT_FAILED".to_string());
        }

        let decrypted = unsafe {
            let slice = if out_blob.cb_data > 0 {
                std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_data as usize)
            } else {
                &[]
            };
            let copied = slice.to_vec();
            LocalFree(out_blob.pb_data as *mut std::ffi::c_void);
            copied
        };

        return String::from_utf8(decrypted).map_err(|_| "DPAPI_INVALID_UTF8".to_string());
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = cipher_bytes;
        Err("DPAPI_UNSUPPORTED_PLATFORM".to_string())
    }
}

fn get_persistent_kv_path(handle: &tauri::AppHandle) -> PathBuf {
    let config_dir = handle
        .path_resolver()
        .app_config_dir()
        .unwrap_or_else(|| PathBuf::from("."));
    let _ = fs::create_dir_all(&config_dir);
    config_dir.join("persistent_kv.json")
}

fn is_allowed_persistent_kv_key(key: &str) -> bool {
    matches!(
        key,
        "dlkam_saved_accounts_v2" | "dlkam_saved_credentials" | "saved_username"
    )
}

#[tauri::command]
fn get_persistent_kv(
    handle: tauri::AppHandle,
) -> Result<serde_json::Map<String, serde_json::Value>, String> {
    let path = get_persistent_kv_path(&handle);
    if !path.exists() {
        return Ok(serde_json::Map::new());
    }
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let parsed: serde_json::Value =
        serde_json::from_str(&content).unwrap_or_else(|_| serde_json::Value::Object(serde_json::Map::new()));
    match parsed {
        serde_json::Value::Object(map) => {
            let mut filtered = serde_json::Map::new();
            for (k, v) in map {
                if is_allowed_persistent_kv_key(&k) && v.is_string() {
                    filtered.insert(k, v);
                }
            }
            Ok(filtered)
        }
        _ => Ok(serde_json::Map::new()),
    }
}

#[tauri::command]
fn set_persistent_kv(
    handle: tauri::AppHandle,
    key: String,
    value: Option<String>,
) -> Result<(), String> {
    if !is_allowed_persistent_kv_key(&key) {
        return Err("INVALID_KV_KEY".to_string());
    }
    if let Some(ref val) = value {
        if val.len() > 65_536 {
            return Err("KV_VALUE_TOO_LARGE".to_string());
        }
    }

    let path = get_persistent_kv_path(&handle);
    let mut map = get_persistent_kv(handle)?;
    match value {
        Some(v) => {
            map.insert(key, serde_json::Value::String(v));
        }
        None => {
            map.remove(&key);
        }
    }

    let tmp_path = path.with_extension("json.tmp");
    let json_data = serde_json::to_string_pretty(&map).map_err(|e| e.to_string())?;
    let mut file = File::create(&tmp_path).map_err(|e| e.to_string())?;
    file.write_all(json_data.as_bytes())
        .map_err(|e| e.to_string())?;
    file.sync_all().ok();
    drop(file);
    if path.exists() {
        let _ = fs::remove_file(&path);
    }
    fs::rename(&tmp_path, &path).map_err(|e| e.to_string())?;
    Ok(())
}

/// Launches a confined local file or installer.
/// Returns `Ok(true)` if launched now, or `Ok(false)` if skipped due to an active/recent installer launch cooldown.
fn launch_local_file_or_installer(handle: &tauri::AppHandle, target: &PathBuf) -> Result<bool, String> {
    if !is_path_confined_in_allowed_dirs(handle, target) {
        let msg = format!("Blocked launch outside confined app directories: {:?}", target);
        eprintln!("[Tauri Security] {}", msg);
        return Err(msg);
    }

    let path_str = target.to_string_lossy().to_string();
    let lower = path_str.to_lowercase();
    if is_forbidden_script_extension(&lower) {
        let msg = format!("Blocked script execution for file: {}", path_str);
        eprintln!("[Tauri Security] {}", msg);
        return Err(msg);
    }

    let file_name_lower = target
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    let is_installer = (lower.ends_with(".exe") || lower.ends_with(".msi"))
        && (file_name_lower.starts_with("dlkam")
            || file_name_lower.starts_with("delkam")
            || file_name_lower.starts_with("sayan"));

    // Single-flight lock + cooldown strictly for installers so rapid clicks can never open multiple NSIS windows
    let _flight_guard = if is_installer {
        let now_ms = current_epoch_ms();
        let last_ms = LAST_INSTALLER_LAUNCH_MS.load(Ordering::SeqCst);
        if last_ms > 0 && now_ms.saturating_sub(last_ms) < INSTALLER_LAUNCH_COOLDOWN_MS {
            return Ok(false);
        }
        if INSTALLER_LAUNCH_IN_FLIGHT
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Ok(false);
        }
        Some(AtomicFlagGuard(&INSTALLER_LAUNCH_IN_FLIGHT))
    } else {
        None
    };

    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                hwnd: isize,
                lp_operation: *const u16,
                lp_file: *const u16,
                lp_parameters: *const u16,
                lp_directory: *const u16,
                n_show_cmd: i32,
            ) -> isize;
        }

        const SW_SHOWNORMAL: i32 = 1;

        if lower.ends_with(".msi") && is_installer {
            if std::process::Command::new("msiexec")
                .args(["/i", &path_str])
                .spawn()
                .is_ok()
            {
                LAST_INSTALLER_LAUNCH_MS.store(current_epoch_ms(), Ordering::SeqCst);
                return Ok(true);
            }
        }

        let op_wide: Vec<u16> = OsStr::new("open")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let file_wide: Vec<u16> = target
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let dir_wide: Vec<u16> = target
            .parent()
            .map(|p| p.as_os_str())
            .unwrap_or_else(|| OsStr::new("."))
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        // Direct Win32 ShellExecuteW avoids PowerShell cold-start delay (5-20s) and triggers native UAC immediately.
        let mut res = unsafe {
            ShellExecuteW(
                0,
                op_wide.as_ptr(),
                file_wide.as_ptr(),
                std::ptr::null(),
                dir_wide.as_ptr(),
                SW_SHOWNORMAL,
            )
        };

        // Sharing violation (26) can happen briefly while Windows Defender scans a newly written installer
        if res == 26 && is_installer {
            std::thread::sleep(Duration::from_millis(450));
            res = unsafe {
                ShellExecuteW(
                    0,
                    op_wide.as_ptr(),
                    file_wide.as_ptr(),
                    std::ptr::null(),
                    dir_wide.as_ptr(),
                    SW_SHOWNORMAL,
                )
            };
        }

        if res > 32 {
            if is_installer {
                LAST_INSTALLER_LAUNCH_MS.store(current_epoch_ms(), Ordering::SeqCst);
            }
            return Ok(true);
        }

        return Err(format!(
            "LAUNCH_FAILED: ShellExecuteW error {} for {}",
            res, path_str
        ));
    }

    #[cfg(target_os = "macos")]
    {
        if std::process::Command::new("open").arg(&path_str).spawn().is_ok() {
            if is_installer {
                LAST_INSTALLER_LAUNCH_MS.store(current_epoch_ms(), Ordering::SeqCst);
            }
            return Ok(true);
        }
    }

    #[cfg(target_os = "linux")]
    {
        if std::process::Command::new("xdg-open").arg(&path_str).spawn().is_ok() {
            if is_installer {
                LAST_INSTALLER_LAUNCH_MS.store(current_epoch_ms(), Ordering::SeqCst);
            }
            return Ok(true);
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        tauri::api::shell::open(&handle.shell_scope(), path_str, None)
            .map(|_| {
                if is_installer {
                    LAST_INSTALLER_LAUNCH_MS.store(current_epoch_ms(), Ordering::SeqCst);
                }
                true
            })
            .map_err(|e| format!("LAUNCH_FAILED: {}", e))
    }
}

#[tauri::command]
async fn open_local_file(handle: tauri::AppHandle, file_name: String) -> Result<String, String> {
    let safe_name = sanitize_desktop_filename(&file_name);
    let handle_clone = handle.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let target = find_desktop_file_in_known_dirs(&handle_clone, &safe_name)
            .ok_or_else(|| "FILE_NOT_FOUND".to_string())?;
        let path_str = target.to_string_lossy().to_string();
        let launched = launch_local_file_or_installer(&handle_clone, &target)?;
        if !launched {
            return Ok("ALREADY_LAUNCHING".to_string());
        }
        Ok(path_str)
    })
    .await
    .map_err(|e| format!("LAUNCH_TASK_ERROR: {}", e))?
}

#[tauri::command]
fn open_local_file_dir(handle: tauri::AppHandle, file_name: String) -> Result<String, String> {
    let safe_name = sanitize_desktop_filename(&file_name);
    let target = find_desktop_file_in_known_dirs(&handle, &safe_name)
        .ok_or_else(|| "FILE_NOT_FOUND".to_string())?;
    let path_str = target.to_string_lossy().to_string();

    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer")
            .args(["/select,", &path_str])
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open")
            .args(["-R", &path_str])
            .spawn();
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(parent) = target.parent() {
            let _ = std::process::Command::new("xdg-open")
                .arg(parent)
                .spawn();
        }
    }

    Ok(path_str)
}

fn cleanup_old_desktop_installers(dir: &PathBuf, keep_file_name: &str) {
    let keep_lower = keep_file_name.to_lowercase();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                let lower = name.to_lowercase();
                let is_setup = (lower.starts_with("dlkam")
                    || lower.starts_with("delkam")
                    || lower.starts_with("sayan"))
                    && (lower.ends_with(".exe") || lower.ends_with(".msi"));
                if is_setup && lower != keep_lower {
                    let _ = fs::remove_file(&path);
                }
            }
        }
    }
}

#[tauri::command]
fn save_and_open_local_file(
    handle: tauri::AppHandle,
    file_name: String,
    bytes: Vec<u8>,
    open_after: Option<bool>,
) -> Result<String, String> {
    let safe_name = sanitize_desktop_filename(&file_name);
    let lower = safe_name.to_lowercase();
    let is_installer = lower.ends_with(".exe") || lower.ends_with(".msi");
    if lower.ends_with(".exe") && (bytes.len() < 1024 || bytes[0] != 0x4D || bytes[1] != 0x5A) {
        return Err("INVALID_INSTALLER_BINARY: Downloaded file is not a valid Windows executable.".to_string());
    }
    let dir = get_desktop_app_files_dir(&handle);
    let target = if is_installer {
        dir.join(&safe_name)
    } else {
        get_unique_desktop_export_path(&dir, &safe_name)
    };
    let mut file = File::create(&target).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    file.sync_all().ok();
    drop(file);
    if is_installer {
        cleanup_old_desktop_installers(&dir, &safe_name);
    }
    let path_str = target.to_string_lossy().to_string();
    if open_after.unwrap_or(true) {
        if let Err(launch_err) = launch_local_file_or_installer(&handle, &target) {
            if is_installer {
                return Err(launch_err);
            }
            #[cfg(target_os = "windows")]
            {
                let _ = std::process::Command::new("explorer")
                    .arg(format!("/select,{}", path_str))
                    .spawn();
            }
        }
    }
    Ok(path_str)
}

#[tauri::command]
async fn download_and_install_desktop_update(
    handle: tauri::AppHandle,
    url: String,
    file_name: String,
) -> Result<String, String> {
    let trimmed_url = url.trim().to_string();
    if !trimmed_url.starts_with("http://") && !trimmed_url.starts_with("https://") {
        return Err("INVALID_UPDATE_URL".to_string());
    }
    let safe_name = sanitize_desktop_filename(&file_name);
    let lower = safe_name.to_lowercase();
    if !lower.ends_with(".exe") && !lower.ends_with(".msi") {
        return Err("INVALID_INSTALLER_EXTENSION".to_string());
    }

    if INSTALLER_DOWNLOAD_IN_FLIGHT
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok("ALREADY_LAUNCHING".to_string());
    }

    let handle_clone = handle.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let _dl_guard = AtomicFlagGuard(&INSTALLER_DOWNLOAD_IN_FLIGHT);
        let dir = get_desktop_app_files_dir(&handle_clone);
        let target = dir.join(&safe_name);
        let temp_target = dir.join(format!("{}.part", safe_name));

        let client = reqwest::blocking::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(600))
            .build()
            .map_err(|e| format!("HTTP_CLIENT_ERROR: {}", e))?;

        let mut resp = client
            .get(&trimmed_url)
            .send()
            .map_err(|e| format!("DOWNLOAD_NETWORK_ERROR: {}", e))?;

        if !resp.status().is_success() {
            return Err(format!("DOWNLOAD_HTTP_ERROR: {}", resp.status().as_u16()));
        }

        let mut out_file = File::create(&temp_target)
            .map_err(|e| format!("FILE_CREATE_ERROR: {}", e))?;

        let mut buf = [0u8; 65536];
        let mut total_bytes: u64 = 0;
        let mut header_bytes: Vec<u8> = Vec::with_capacity(4);

        loop {
            let n = resp
                .read(&mut buf)
                .map_err(|e| format!("DOWNLOAD_READ_ERROR: {}", e))?;
            if n == 0 {
                break;
            }
            if header_bytes.len() < 4 {
                let take = std::cmp::min(4 - header_bytes.len(), n);
                header_bytes.extend_from_slice(&buf[..take]);
            }
            out_file
                .write_all(&buf[..n])
                .map_err(|e| format!("FILE_WRITE_ERROR: {}", e))?;
            total_bytes += n as u64;
        }
        out_file.sync_all().ok();
        drop(out_file);

        if total_bytes < 100 * 1024 {
            let _ = fs::remove_file(&temp_target);
            return Err(format!("DOWNLOAD_TOO_SMALL: {} bytes", total_bytes));
        }

        if lower.ends_with(".exe")
            && (header_bytes.len() < 2 || header_bytes[0] != 0x4D || header_bytes[1] != 0x5A)
        {
            let _ = fs::remove_file(&temp_target);
            return Err("INVALID_INSTALLER_BINARY: Server did not return a valid Windows .exe file.".to_string());
        }

        if target.exists() {
            let _ = fs::remove_file(&target);
        }
        fs::rename(&temp_target, &target)
            .map_err(|e| format!("FILE_RENAME_ERROR: {}", e))?;

        cleanup_old_desktop_installers(&dir, &safe_name);
        let launched = launch_local_file_or_installer(&handle_clone, &target)?;
        if !launched {
            return Ok("ALREADY_LAUNCHING".to_string());
        }

        Ok(target.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("DOWNLOAD_TASK_ERROR: {}", e))?
}

#[tauri::command]
fn check_desktop_update(
    handle: tauri::AppHandle,
    custom_url: Option<String>,
) -> UpdateCheckResult {
    let config = get_or_create_config(&handle);
    let app_version = handle.package_info().version.to_string();

    let target_endpoint = if let Some(u) = custom_url {
        if !u.trim().is_empty() {
            u
        } else {
            config.update_url.clone()
        }
    } else {
        config.update_url.clone()
    };

    let resolved_url = if !target_endpoint.trim().is_empty() {
        target_endpoint
    } else if !config.server_url.trim().is_empty() {
        format!("{}/api/desktop/updater.json", config.server_url.trim_end_matches('/'))
    } else {
        format!("{}/api/desktop/updater.json", DEFAULT_SERVER_URL)
    };

    let lower_resolved = resolved_url.trim().to_lowercase();
    if !(lower_resolved.starts_with("http://") || lower_resolved.starts_with("https://")) {
        return UpdateCheckResult {
            has_update: false,
            current_version: app_version,
            latest_version: "نامشخص".to_string(),
            download_url: "".to_string(),
            release_notes: "".to_string(),
            error: Some("آدرس آپدیت نامعتبر است (فقط HTTP/HTTPS مجاز است).".to_string()),
        };
    }

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(5))
        .build();

    match client {
        Ok(c) => match c.get(&resolved_url).send() {
            Ok(response) => {
                if response.status().is_success() {
                    if let Ok(manifest) = response.json::<TauriUpdateManifest>() {
                        let latest_ver = manifest.version.unwrap_or_else(|| app_version.clone());
                        let notes = manifest.notes.unwrap_or_default();

                        let mut dl_url = "".to_string();
                        if let Some(platforms) = manifest.platforms {
                            if let Some(win) = platforms.get("windows-x86_64") {
                                if let Some(u) = win.get("url").and_then(|v| v.as_str()) {
                                    dl_url = u.to_string();
                                }
                            }
                        }

                        let has_update = latest_ver != app_version;
                        UpdateCheckResult {
                            has_update,
                            current_version: app_version,
                            latest_version: latest_ver,
                            download_url: dl_url,
                            release_notes: notes,
                            error: None,
                        }
                    } else {
                        UpdateCheckResult {
                            has_update: false,
                            current_version: app_version,
                            latest_version: "نامشخص".to_string(),
                            download_url: "".to_string(),
                            release_notes: "".to_string(),
                            error: Some("فرمت فایل بروزرسانی نامعتبر است".to_string()),
                        }
                    }
                } else {
                    UpdateCheckResult {
                        has_update: false,
                        current_version: app_version,
                        latest_version: "نامشخص".to_string(),
                        download_url: "".to_string(),
                        release_notes: "".to_string(),
                        error: Some(format!("پاسخ ناموفق سرور: {}", response.status())),
                    }
                }
            }
            Err(e) => UpdateCheckResult {
                has_update: false,
                current_version: app_version,
                latest_version: "نامشخص".to_string(),
                download_url: "".to_string(),
                release_notes: "".to_string(),
                error: Some(format!("عدم برقراری ارتباط با لینک آپدیت: {}", e)),
            },
        },
        Err(e) => UpdateCheckResult {
            has_update: false,
            current_version: app_version,
            latest_version: "نامشخص".to_string(),
            download_url: "".to_string(),
            release_notes: "".to_string(),
            error: Some(e.to_string()),
        },
    }
}

fn get_or_create_config(handle: &tauri::AppHandle) -> ClientConfig {
    let config_dir = handle
        .path_resolver()
        .app_config_dir()
        .unwrap_or_else(|| PathBuf::from("."));

    let config_file = config_dir.join("config.json");

    if config_file.exists() {
        if let Ok(content) = fs::read_to_string(&config_file) {
            if let Ok(mut config) = serde_json::from_str::<ClientConfig>(&content) {
                let lower_srv = config.server_url.trim().to_lowercase();
                if lower_srv.is_empty() || lower_srv.contains("tauri.localhost") {
                    config.server_url = DEFAULT_SERVER_URL.to_string();
                }
                return config;
            }
        }
    }

    let default_config = ClientConfig::default();
    if let Ok(_) = fs::create_dir_all(&config_dir) {
        if let Ok(mut file) = File::create(config_file) {
            let _ = file.write_all(
                serde_json::to_string_pretty(&default_config)
                    .unwrap()
                    .as_bytes(),
            );
        }
    }

    default_config
}

#[tauri::command]
fn get_barcode_wedge_support() -> bool {
    cfg!(target_os = "windows")
}

#[tauri::command]
fn type_barcode_to_active_window(
    text: String,
    suffix: Option<String>,
    char_delay_ms: Option<u64>,
    focus_sayan: Option<bool>,
) -> Result<bool, String> {
    let clean: String = text
        .chars()
        .filter(|c| !c.is_control())
        .take(128)
        .collect();
    let trimmed = clean.trim();
    if trimmed.is_empty() {
        return Err("بارکد خالی است".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        #[repr(C)]
        #[derive(Copy, Clone)]
        struct KeybdInput {
            w_vk: u16,
            w_scan: u16,
            dw_flags: u32,
            time: u32,
            dw_extra_info: usize,
        }

        #[repr(C)]
        #[derive(Copy, Clone)]
        struct Input {
            r#type: u32,
            ki: KeybdInput,
            _pad: [u8; 8],
        }

        type EnumWindowsProc = extern "system" fn(isize, isize) -> i32;

        #[link(name = "user32")]
        extern "system" {
            fn SendInput(c_inputs: u32, p_inputs: *const Input, cb_size: i32) -> u32;
            fn EnumWindows(lp_enum_func: EnumWindowsProc, l_param: isize) -> i32;
            fn IsWindowVisible(h_wnd: isize) -> i32;
            fn GetWindowTextW(h_wnd: isize, lp_string: *mut u16, n_max_count: i32) -> i32;
            fn IsIconic(h_wnd: isize) -> i32;
            fn ShowWindow(h_wnd: isize, n_cmd_show: i32) -> i32;
            fn SetForegroundWindow(h_wnd: isize) -> i32;
        }

        if focus_sayan.unwrap_or(false) {
            extern "system" fn enum_sayan_window(hwnd: isize, lparam: isize) -> i32 {
                unsafe {
                    if IsWindowVisible(hwnd) == 0 {
                        return 1;
                    }
                    let mut buf = [0u16; 256];
                    let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
                    if len <= 0 {
                        return 1;
                    }
                    let title = String::from_utf16_lossy(&buf[..len as usize]);
                    let lower = title.to_lowercase();
                    if lower.contains("sayan")
                        || title.contains("\u{0633}\u{0627}\u{06CC}\u{0627}\u{0646}")
                        || title.contains("\u{0633}\u{0627}\u{064A}\u{0627}\u{0646}")
                    {
                        let out_ptr = lparam as *mut isize;
                        if !out_ptr.is_null() {
                            *out_ptr = hwnd;
                        }
                        return 0;
                    }
                }
                1
            }

            let mut found_hwnd: isize = 0;
            unsafe {
                EnumWindows(enum_sayan_window, (&mut found_hwnd as *mut isize) as isize);
                if found_hwnd != 0 {
                    if IsIconic(found_hwnd) != 0 {
                        ShowWindow(found_hwnd, 9);
                    }
                    SetForegroundWindow(found_hwnd);
                    std::thread::sleep(Duration::from_millis(60));
                }
            }
        }

        const INPUT_KEYBOARD: u32 = 1;
        const KEYEVENTF_KEYUP: u32 = 0x0002;
        const KEYEVENTF_UNICODE: u32 = 0x0004;
        const VK_RETURN: u16 = 0x0D;
        const VK_TAB: u16 = 0x09;

        let send_unicode = |code_unit: u16| {
            let inputs = [
                Input {
                    r#type: INPUT_KEYBOARD,
                    ki: KeybdInput {
                        w_vk: 0,
                        w_scan: code_unit,
                        dw_flags: KEYEVENTF_UNICODE,
                        time: 0,
                        dw_extra_info: 0,
                    },
                    _pad: [0; 8],
                },
                Input {
                    r#type: INPUT_KEYBOARD,
                    ki: KeybdInput {
                        w_vk: 0,
                        w_scan: code_unit,
                        dw_flags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                        time: 0,
                        dw_extra_info: 0,
                    },
                    _pad: [0; 8],
                },
            ];
            unsafe {
                SendInput(2, inputs.as_ptr(), std::mem::size_of::<Input>() as i32);
            }
        };

        let send_vk = |vk: u16| {
            let inputs = [
                Input {
                    r#type: INPUT_KEYBOARD,
                    ki: KeybdInput {
                        w_vk: vk,
                        w_scan: 0,
                        dw_flags: 0,
                        time: 0,
                        dw_extra_info: 0,
                    },
                    _pad: [0; 8],
                },
                Input {
                    r#type: INPUT_KEYBOARD,
                    ki: KeybdInput {
                        w_vk: vk,
                        w_scan: 0,
                        dw_flags: KEYEVENTF_KEYUP,
                        time: 0,
                        dw_extra_info: 0,
                    },
                    _pad: [0; 8],
                },
            ];
            unsafe {
                SendInput(2, inputs.as_ptr(), std::mem::size_of::<Input>() as i32);
            }
        };

        let delay = char_delay_ms.unwrap_or(4).min(40);
        for u in trimmed.encode_utf16() {
            send_unicode(u);
            if delay > 0 {
                std::thread::sleep(Duration::from_millis(delay));
            }
        }

        let suf = suffix.unwrap_or_else(|| "enter".to_string());
        match suf.as_str() {
            "enter" => {
                std::thread::sleep(Duration::from_millis(25));
                send_vk(VK_RETURN);
            }
            "tab" => {
                std::thread::sleep(Duration::from_millis(25));
                send_vk(VK_TAB);
            }
            "enter2" => {
                std::thread::sleep(Duration::from_millis(25));
                send_vk(VK_RETURN);
                std::thread::sleep(Duration::from_millis(70));
                send_vk(VK_RETURN);
            }
            "tab_enter" => {
                std::thread::sleep(Duration::from_millis(25));
                send_vk(VK_TAB);
                std::thread::sleep(Duration::from_millis(50));
                send_vk(VK_RETURN);
            }
            _ => {}
        }

        return Ok(true);
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (suffix, char_delay_ms, focus_sayan);
        Err("تایپ مستقیم سیستمی فقط روی ویندوز پشتیبانی می‌شود.".to_string())
    }
}

fn main() {
    #[cfg(target_os = "windows")]
    {
        // 1. Explicitly assign AppUserModelID so Windows Taskbar, Shell and Task Manager recognize the application identity
        #[link(name = "shell32")]
        extern "system" {
            fn SetCurrentProcessExplicitAppUserModelID(app_id: *const u16) -> i32;
        }
        use std::os::windows::ffi::OsStrExt;
        let app_id_wide: Vec<u16> = std::ffi::OsStr::new("ir.dlkam.desktop.app")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        unsafe {
            let _ = SetCurrentProcessExplicitAppUserModelID(app_id_wide.as_ptr());
        }

        // 2. Configure Edge WebView2 browser switches to drastically reduce RAM & CPU usage:
        // - Limit renderers to 1 process
        // - Limit V8 JavaScript heap to 256MB with aggressive optimize_for_size GC
        // - Disable non-essential background Chromium modules (Translate, Autofill, OptimizationHints)
        // - Disable shader disk cache to keep GPU process lightweight
        // - Enable Windows 11 EcoQoS (Efficiency Mode) for background helper processes
        let browser_args = "--app-name=Dlkam \
                            --renderer-process-limit=1 \
                            --js-flags=\"--max-old-space-size=256 --optimize_for_size\" \
                            --disable-features=Translate,OptimizationHints,MediaRouter,CalculateNativeWinOcclusion,InterestFeedContentSuggestions,AutofillServerCommunication,CertificateTransparencyComponentUpdater \
                            --disable-background-networking \
                            --disable-component-update \
                            --disable-domain-reliability \
                            --disable-breakpad \
                            --disable-gpu-shader-disk-cache \
                            --enable-features=UseEcoQoSForBackgroundProcess";

        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", browser_args);
    }

    tauri::Builder::default()
        .setup(|app| {
            let handle = app.app_handle();
            let config = get_or_create_config(&handle);

            println!("Initializing Sayan Desktop application in mode: {}", config.role);

            // If Server mode is configured, start the Axum embedded server in background
            if config.role == "Server" {
                let port = config.port;
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = server::start_embedded_server(port, None).await {
                        eprintln!("Failed to start embedded server: {}", e);
                    }
                });
            }

            // Window title using pure ASCII escape for "دلکام" to avoid any encoding/quote bugs on Windows
            let window_title = "\u{062F}\u{0644}\u{06A9}\u{0627}\u{0645}";
            let icon_rgba = include_bytes!("../icons/icon-64x64.rgba");

            let win = match app.get_window("main") {
                Some(w) => w,
                None => {
                    let window_url = WindowUrl::App("index.html".into());
                    WindowBuilder::new(app, "main", window_url)
                        .title(window_title)
                        .inner_size(1366.0, 840.0)
                        .min_inner_size(960.0, 640.0)
                        .resizable(true)
                        .fullscreen(false)
                        .decorations(true)
                        .center()
                        .icon(tauri::Icon::Rgba {
                            rgba: icon_rgba.to_vec(),
                            width: 64,
                            height: 64,
                        })?
                        .build()
                        .expect("failed to spawn main window")
                }
            };

            let _ = win.set_title(window_title);
            let _ = win.set_icon(tauri::Icon::Rgba {
                rgba: icon_rgba.to_vec(),
                width: 64,
                height: 64,
            });

            let win_for_close = win.clone();
            win.on_window_event(move |event| {
                if let tauri::WindowEvent::Focused(true) = event {
                    let _ = win_for_close.request_user_attention(None);
                }
                if let tauri::WindowEvent::CloseRequested { .. } = event {
                    let _ = win_for_close.eval(
                        "try { localStorage.removeItem('app_current_user'); localStorage.removeItem('app_auth_token'); localStorage.removeItem('app_refresh_token'); sessionStorage.removeItem('dlkam_desktop_session_active'); window.dispatchEvent(new CustomEvent('desktop-auto-logout')); } catch(e) {}",
                    );
                }
                if let tauri::WindowEvent::Destroyed = event {
                    std::process::exit(0);
                }
            });
            let _ = win.maximize();
            let _ = win.show();
            let _ = win.set_focus();
            let win_clone = win.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(150)).await;
                let _ = win_clone.maximize();
                let _ = win_clone.set_title(window_title);
                let _ = win_clone.set_icon(tauri::Icon::Rgba {
                    rgba: icon_rgba.to_vec(),
                    width: 64,
                    height: 64,
                });
                tokio::time::sleep(std::time::Duration::from_millis(350)).await;
                let _ = win_clone.maximize();
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_client_config,
            save_client_config,
            check_desktop_update,
            start_server_cmd,
            get_app_version,
            delete_local_file,
            check_local_file_exists,
            open_local_file,
            open_local_file_dir,
            save_and_open_local_file,
            download_and_install_desktop_update,
            get_barcode_wedge_support,
            type_barcode_to_active_window,
            focus_main_window,
            clear_tauri_attention,
            show_native_notification,
            open_microphone_settings,
            encrypt_secret,
            decrypt_secret,
            get_persistent_kv,
            set_persistent_kv
        ])
        .run(tauri::generate_context!())
        .expect("error_running_tauri");
}
