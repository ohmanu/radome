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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![daemon_info])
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
    fn rejects_a_broken_file() {
        assert!(parse_info("{").unwrap_err().starts_with("daemon.json inválido"));
    }
}
