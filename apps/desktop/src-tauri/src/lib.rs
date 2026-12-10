//! RADOME Desktop shell. The webview is a thin client of radomed (ADR-0001):
//! the Rust side only tells it where the daemon is.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct DaemonEndpoint {
    pub port: u16,
    pub token: String,
}

/// ~/.radome, or $RADOME_HOME (same rule as packages/daemon/src/info.ts).
fn radome_home() -> Option<PathBuf> {
    if let Some(h) = std::env::var_os("RADOME_HOME") {
        return Some(PathBuf::from(h));
    }
    let home = std::env::var_os("USERPROFILE")?;
    Some(PathBuf::from(home).join(".radome"))
}

pub fn parse_info(text: &str) -> Result<DaemonEndpoint, String> {
    serde_json::from_str::<DaemonEndpoint>(text).map_err(|e| format!("daemon.json inválido: {e}"))
}

/// Port and token of the running daemon, read from its connection file.
#[tauri::command]
fn daemon_info() -> Result<DaemonEndpoint, String> {
    let path = radome_home().ok_or("no se encuentra el directorio de usuario")?.join("daemon.json");
    let text = std::fs::read_to_string(&path).map_err(|_| "radomed no está en marcha (falta ~/.radome/daemon.json)".to_string())?;
    parse_info(&text)
}

/// Only web and mail links leave the app: no files, no other protocols, nothing odd inside.
pub fn web_url(url: &str) -> Result<&str, String> {
    let lower = url.to_ascii_lowercase();
    let scheme = ["https://", "http://", "mailto:"].iter().any(|p| lower.starts_with(p));
    let clean = url.len() <= 2048 && !url.chars().any(|c| c.is_control() || c.is_whitespace() || c == '"');
    if scheme && clean { Ok(url) } else { Err(format!("enlace no permitido: {url}")) }
}

/// Open a link in the person's default browser (the webview ignores `target="_blank"`).
/// `url.dll` takes the URL as data: no shell parses it.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let url = web_url(&url)?;
    std::process::Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("no se pudo abrir el navegador: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![daemon_info, open_url])
        .run(tauri::generate_context!())
        .expect("error al arrancar RADOME Desktop");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_daemon_connection_file_ignoring_extra_fields() {
        let ep = parse_info(r#"{"port":47321,"token":"abc","pid":1,"version":"0.0.0","startedAt":"x"}"#).unwrap();
        assert_eq!(ep, DaemonEndpoint { port: 47321, token: "abc".into() });
    }

    #[test]
    fn opens_only_web_and_mail_links() {
        assert_eq!(web_url("https://github.com/o/r/pull/6"), Ok("https://github.com/o/r/pull/6"));
        assert!(web_url("mailto:a@b.c").is_ok());
        for bad in ["file:///C:/x", r"C:\Windows\x.exe", "javascript:alert(1)", "https://a b", "https://a\"&calc", ""] {
            assert!(web_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn rejects_a_broken_file() {
        assert!(parse_info("{").unwrap_err().starts_with("daemon.json inválido"));
    }
}
