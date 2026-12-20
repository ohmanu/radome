//! RADOME Desktop shell. The webview is a thin client of radomed (ADR-0001):
//! the Rust side only tells it where the daemon is.

use serde::{Deserialize, Serialize};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tauri::Manager;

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

/// Is a radomed answering on the port of its connection file?
fn daemon_alive(home: &Path) -> bool {
    let Ok(text) = std::fs::read_to_string(home.join("daemon.json")) else { return false };
    let Ok(ep) = parse_info(&text) else { return false };
    let addr = SocketAddr::from(([127, 0, 0, 1], ep.port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
}

/// The installed app carries Node and radomed in `sidecar/` (ADR-0022): with no radomed running,
/// start it detached, logging to ~/.radome/daemon.log, as `rad` would. The window shows
/// «conectando» and retries until it is up. In development `rad` starts it from the sources.
fn ensure_daemon(resources: Option<PathBuf>) {
    let (Some(home), Some(res)) = (radome_home(), resources) else { return };
    let dir = res.join("sidecar");
    let (node, entry) = (dir.join("node.exe"), dir.join("radomed.mjs"));
    if !node.exists() || !entry.exists() || daemon_alive(&home) {
        return;
    }
    let _ = std::fs::create_dir_all(&home);
    let log = std::fs::OpenOptions::new().create(true).append(true).open(home.join("daemon.log"));
    let mut cmd = std::process::Command::new(node);
    cmd.arg(entry).stdin(Stdio::null());
    match log.and_then(|l| Ok((l.try_clone()?, l))) {
        Ok((out, err)) => cmd.stdout(out).stderr(err),
        Err(_) => cmd.stdout(Stdio::null()).stderr(Stdio::null()),
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW);
    }
    let _ = cmd.spawn();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            ensure_daemon(app.path().resource_dir().ok());
            Ok(())
        })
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
    fn no_daemon_without_a_connection_file_or_a_listener() {
        let dir = std::env::temp_dir().join(format!("radome-alive-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!daemon_alive(&dir));
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::fs::write(dir.join("daemon.json"), format!(r#"{{"port":{port},"token":"t"}}"#)).unwrap();
        assert!(daemon_alive(&dir));
        drop(l);
        assert!(!daemon_alive(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_a_broken_file() {
        assert!(parse_info("{").unwrap_err().starts_with("daemon.json inválido"));
    }
}
