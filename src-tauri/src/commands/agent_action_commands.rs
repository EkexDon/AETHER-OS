//! Router commands for agent-action variants that need more than the
//! synchronous `execute_action` path. Each variant here corresponds to a
//! specific `AgentAction` discriminator and forwards to the right engine.

use tauri::State;

use crate::engine::error::AetherError;
use crate::engine::web_clipper::ClippedPage;
use crate::AppState;

const PRIVATE_ADDRESS: &str = "The agent does not read pages of this computer or the home network.";

/// Services on this computer or in the home network often trust whoever asks,
/// so the agent keeps out of them.
fn is_private_address(url: &str) -> bool {
    let Ok(url) = url::Url::parse(url.trim()) else {
        return false; // The clipper explains what is wrong with it.
    };
    match url.host() {
        Some(url::Host::Domain(name)) => {
            let name = name.trim_end_matches('.').to_lowercase();
            name == "localhost"
                || [".localhost", ".local", ".internal", ".lan", ".home.arpa"]
                    .iter()
                    .any(|end| name.ends_with(end))
        }
        Some(url::Host::Ipv4(ip)) => is_private_v4(ip),
        Some(url::Host::Ipv6(ip)) => {
            ip.to_ipv4_mapped().is_some_and(is_private_v4)
                || ip.is_loopback()
                || ip.is_unspecified()
                || matches!(ip.segments()[0] & 0xfe00, 0xfc00)
                || matches!(ip.segments()[0] & 0xffc0, 0xfe80)
        }
        None => false,
    }
}

fn is_private_v4(ip: std::net::Ipv4Addr) -> bool {
    ip.is_loopback() || ip.is_private() || ip.is_link_local() || ip.is_unspecified()
}

#[derive(serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AgentActionResult {
    /// `OpenUrl` succeeded — the URL is in the system browser.
    Opened { url: String },
    /// `ClipUrl` returned the extracted page; the frontend should now do
    /// HTML→Markdown and call `cmd_create_note` to write the note.
    ClippedPage { path: ClippedPage },
}

/// Open a URL in the system browser. Used by `AgentAction::OpenUrl`.
#[tauri::command]
pub async fn cmd_agent_open_url(
    state: State<'_, AppState>,
    url: String,
) -> Result<AgentActionResult, String> {
    state
        .browser
        .open_url(&url)
        .map_err(|e: AetherError| e.to_string())?;
    Ok(AgentActionResult::Opened { url })
}

/// Fetch a web page and return its readable content. The frontend then
/// runs HTML→Markdown and writes the note. Used by `AgentAction::ClipUrl`.
#[tauri::command]
pub async fn cmd_agent_clip_url(
    state: State<'_, AppState>,
    url: String,
) -> Result<AgentActionResult, String> {
    if is_private_address(&url) {
        return Err(PRIVATE_ADDRESS.to_owned());
    }
    let page = state.clipper.clip(&url).await.map_err(|e| e.to_string())?;
    // A public address may lead to a private one.
    if is_private_address(&page.url) {
        return Err(PRIVATE_ADDRESS.to_owned());
    }
    Ok(AgentActionResult::ClippedPage { path: page })
}

#[cfg(test)]
mod tests {
    use super::is_private_address;

    #[test]
    fn the_home_network_is_off_limits() {
        for url in [
            "http://localhost:11434/api/tags",
            "http://LOCALHOST./",
            "http://127.0.0.1",
            "http://192.168.0.1/admin",
            "http://10.1.2.3",
            "http://169.254.169.254/latest/meta-data",
            "http://[::1]:3000",
            "http://[::ffff:127.0.0.1]/",
            "http://[fe80::1]/",
            "http://nas.local/",
            "http://2130706433/",
        ] {
            assert!(is_private_address(url), "{url}");
        }
        for url in [
            "https://example.com",
            "http://8.8.8.8/",
            "https://localhost.example.com",
            "nonsense",
        ] {
            assert!(!is_private_address(url), "{url}");
        }
    }
}
