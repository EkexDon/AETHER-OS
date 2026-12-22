//! The few system switches a program may use without special rights:
//! volume, Wi-Fi, keeping the computer awake, screenshots, ending a process.
//! What a platform does not offer is reported as missing, never guessed.

use std::path::{Path, PathBuf};
#[cfg(not(windows))]
use std::process::Child;
use std::process::{Command, Stdio};
use std::sync::Mutex;

use serde::Serialize;

use crate::engine::desktop;
use crate::engine::error::AetherError;

fn say<T>(text: impl Into<String>) -> Result<T, AetherError> {
    Err(AetherError::Message(text.into()))
}

/// The switches as they are now; `None` means this computer has none.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ControlState {
    pub volume: Option<Volume>,
    pub wifi: Option<bool>,
    pub awake: Option<bool>,
    pub screenshot: bool,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
pub struct Volume {
    /// 0–100.
    pub level: u8,
    pub muted: bool,
}

/// Where a screenshot goes and what it shows.
#[derive(Debug, Clone, Copy, PartialEq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Shot {
    /// The person picks an area or window.
    Select,
    Screen,
}

/// What keeps the computer awake: a helper program, or a wish to Windows.
#[cfg(not(windows))]
type AwakeHelper = Child;
#[cfg(windows)]
type AwakeHelper = crate::engine::windows_shell::Awake;

/// Holds the helper that keeps the computer awake.
#[derive(Default)]
pub struct SystemControls {
    awake: Mutex<Option<AwakeHelper>>,
}

fn run(program: &str, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new(program);
    desktop::hide_console(&mut cmd);
    let output = cmd.args(args).stdin(Stdio::null()).output().ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

/// `output volume:44, input volume:46, alert volume:100, output muted:false`
#[cfg_attr(windows, allow(dead_code))]
fn parse_mac_volume(text: &str) -> Option<Volume> {
    let field = |name: &str| {
        text.split(',')
            .find_map(|part| part.trim().strip_prefix(name)?.strip_prefix(':'))
            .map(str::trim)
    };
    Some(Volume {
        level: field("output volume")?.parse::<u8>().ok()?.min(100),
        muted: field("output muted")? == "true",
    })
}

/// `Volume: 0.44 [MUTED]` (wpctl)
#[cfg_attr(windows, allow(dead_code))]
fn parse_linux_volume(text: &str) -> Option<Volume> {
    let mut words = text.trim().strip_prefix("Volume:")?.split_whitespace();
    let level = words.next()?.parse::<f32>().ok()?;
    Some(Volume {
        level: (level * 100.0).round().clamp(0.0, 100.0) as u8,
        muted: words.next() == Some("[MUTED]"),
    })
}

/// The Wi-Fi device in `networksetup -listallhardwareports`.
#[cfg_attr(windows, allow(dead_code))]
fn parse_wifi_device(text: &str) -> Option<String> {
    let mut lines = text.lines();
    lines.find(|l| l.trim() == "Hardware Port: Wi-Fi")?;
    lines
        .next()?
        .trim()
        .strip_prefix("Device: ")
        .map(str::to_owned)
}

#[cfg_attr(windows, allow(dead_code))]
fn wifi_device() -> Option<String> {
    parse_wifi_device(&run("networksetup", &["-listallhardwareports"])?)
}

impl SystemControls {
    pub fn state(&self) -> ControlState {
        ControlState {
            volume: self.volume(),
            wifi: self.wifi(),
            awake: Some(self.is_awake()),
            screenshot: cfg!(any(target_os = "macos", windows)),
        }
    }

    fn volume(&self) -> Option<Volume> {
        #[cfg(windows)]
        return crate::engine::windows_shell::volume();
        #[cfg(not(windows))]
        if cfg!(target_os = "macos") {
            parse_mac_volume(&run("osascript", &["-e", "get volume settings"])?)
        } else if cfg!(target_os = "linux") {
            parse_linux_volume(&run("wpctl", &["get-volume", "@DEFAULT_AUDIO_SINK@"])?)
        } else {
            None
        }
    }

    #[cfg(windows)]
    pub fn set_volume(&self, level: u8, muted: bool) -> Result<(), AetherError> {
        crate::engine::windows_shell::set_volume(level, muted)
    }

    #[cfg(not(windows))]
    pub fn set_volume(&self, level: u8, muted: bool) -> Result<(), AetherError> {
        let level = level.min(100);
        let done = if cfg!(target_os = "macos") {
            let script = format!(
                "set volume output volume {level} output muted {}",
                if muted { "true" } else { "false" }
            );
            run("osascript", &["-e", &script]).is_some()
        } else {
            let share = format!("{level}%");
            run("wpctl", &["set-volume", "@DEFAULT_AUDIO_SINK@", &share]).is_some()
                && run(
                    "wpctl",
                    &[
                        "set-mute",
                        "@DEFAULT_AUDIO_SINK@",
                        if muted { "1" } else { "0" },
                    ],
                )
                .is_some()
        };
        if done {
            Ok(())
        } else {
            say("The volume did not change.")
        }
    }

    fn wifi(&self) -> Option<bool> {
        #[cfg(windows)]
        return crate::engine::windows_shell::wifi();
        #[cfg(not(windows))]
        if cfg!(target_os = "macos") {
            let state = run("networksetup", &["-getairportpower", &wifi_device()?])?;
            Some(state.trim_end().ends_with("On"))
        } else if cfg!(target_os = "linux") {
            Some(run("nmcli", &["radio", "wifi"])?.trim() == "enabled")
        } else {
            None
        }
    }

    #[cfg(windows)]
    pub fn set_wifi(&self, on: bool) -> Result<(), AetherError> {
        crate::engine::windows_shell::set_wifi(on)
    }

    #[cfg(not(windows))]
    pub fn set_wifi(&self, on: bool) -> Result<(), AetherError> {
        let word = if on { "on" } else { "off" };
        let done = if cfg!(target_os = "macos") {
            wifi_device()
                .and_then(|device| run("networksetup", &["-setairportpower", &device, word]))
        } else {
            run("nmcli", &["radio", "wifi", word])
        };
        match done {
            Some(_) => Ok(()),
            None => say("The system did not let AETHER switch Wi-Fi."),
        }
    }

    #[cfg(windows)]
    fn is_awake(&self) -> bool {
        self.awake
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_some()
    }

    #[cfg(windows)]
    pub fn set_awake(&self, on: bool) -> Result<(), AetherError> {
        let mut helper = self.awake.lock().unwrap_or_else(|e| e.into_inner());
        if !on {
            *helper = None;
        } else if helper.is_none() {
            *helper = Some(AwakeHelper::start()?);
        }
        Ok(())
    }

    #[cfg(not(windows))]
    fn is_awake(&self) -> bool {
        let mut helper = self.awake.lock().unwrap_or_else(|e| e.into_inner());
        // It can have been ended from outside.
        if helper
            .as_mut()
            .is_some_and(|c| !matches!(c.try_wait(), Ok(None)))
        {
            *helper = None;
        }
        helper.is_some()
    }

    /// Keep the display and the computer from going to sleep.
    #[cfg(not(windows))]
    pub fn set_awake(&self, on: bool) -> Result<(), AetherError> {
        let running = self.is_awake();
        let mut helper = self.awake.lock().unwrap_or_else(|e| e.into_inner());
        if !on {
            if let Some(mut child) = helper.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
            return Ok(());
        }
        if running {
            return Ok(());
        }
        let own = std::process::id().to_string();
        let (program, args): (&str, Vec<&str>) = if cfg!(target_os = "macos") {
            // `-w`: ends with AETHER, even when that crashes.
            ("caffeinate", vec!["-di", "-w", &own])
        } else {
            (
                "systemd-inhibit",
                vec![
                    "--what=idle:sleep",
                    "--who=AETHER",
                    "--why=Asked to stay awake",
                    "sleep",
                    "infinity",
                ],
            )
        };
        match Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            Ok(child) => {
                *helper = Some(child);
                Ok(())
            }
            Err(_) => say("This computer has no way to be kept awake."),
        }
    }

    /// Take a screenshot into `folder`; `None` when the person cancelled.
    pub fn screenshot(&self, shot: Shot, folder: &Path) -> Result<Option<PathBuf>, AetherError> {
        if !cfg!(any(target_os = "macos", windows)) {
            return say("Screenshots are only possible on Mac and Windows so far.");
        }
        let name = chrono::Local::now().format("Screenshot %Y-%m-%d at %H.%M.%S.png");
        let target = folder.join(name.to_string());
        // Windows' own tool asks for the part itself, whatever was wanted.
        #[cfg(windows)]
        {
            let _ = shot;
            crate::engine::windows_shell::screenshot(&target)
        }
        #[cfg(not(windows))]
        self.capture(shot, target)
    }

    #[cfg(not(windows))]
    fn capture(&self, shot: Shot, target: PathBuf) -> Result<Option<PathBuf>, AetherError> {
        let mut cmd = Command::new("screencapture");
        if shot == Shot::Select {
            cmd.arg("-i");
        }
        cmd.arg(&target).status()?;
        Ok(target.exists().then_some(target))
    }
}

impl Drop for SystemControls {
    fn drop(&mut self) {
        let _ = self.set_awake(false);
    }
}

/// Ask a process to end, like closing its window. AETHER itself and system
/// processes are refused.
pub fn quit_process(pid: u32) -> Result<(), AetherError> {
    if pid <= 1 || pid == std::process::id() {
        return say("This process has to keep running.");
    }
    #[cfg(unix)]
    {
        // SAFETY: `kill` has no memory-safety preconditions; the system
        // refuses processes of other users.
        let done = unsafe { libc::kill(pid as libc::pid_t, libc::SIGTERM) } == 0;
        if done {
            return Ok(());
        }
        match std::io::Error::last_os_error().raw_os_error() {
            Some(libc::ESRCH) => say("It has already ended."),
            _ => say("This process belongs to the system."),
        }
    }
    #[cfg(not(unix))]
    match run("taskkill", &["/PID", &pid.to_string()]) {
        Some(_) => Ok(()),
        None => say("The process did not end."),
    }
}

/// The icon file an app bundle names in its `Info.plist`.
fn icon_file(app: &Path) -> Option<PathBuf> {
    #[derive(serde::Deserialize)]
    struct Info {
        #[serde(rename = "CFBundleIconFile")]
        icon: Option<String>,
    }
    let info: Info = plist::from_file(app.join("Contents/Info.plist")).ok()?;
    let name = info.icon.filter(|n| !n.contains('/'))?;
    let resources = app.join("Contents/Resources");
    [
        resources.join(&name),
        resources.join(format!("{name}.icns")),
    ]
    .into_iter()
    .find(|p| p.is_file())
}

/// An app's icon as PNG, made once and kept in `cache`.
pub fn app_icon(app: &Path, cache: &Path) -> Option<Vec<u8>> {
    let icon = icon_file(app)?;
    let changed = icon.metadata().ok()?.modified().ok()?;
    let key = blake3::hash(format!("{}{changed:?}", icon.display()).as_bytes()).to_hex();
    let png = cache.join(format!("{key}.png"));
    if !png.exists() {
        std::fs::create_dir_all(cache).ok()?;
        run(
            "sips",
            &[
                "-s",
                "format",
                "png",
                "-Z",
                "128",
                &icon.to_string_lossy(),
                "--out",
                &png.to_string_lossy(),
            ],
        )?;
    }
    std::fs::read(png).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_volume() {
        let mac = "output volume:44, input volume:46, alert volume:100, output muted:true\n";
        assert_eq!(
            parse_mac_volume(mac),
            Some(Volume {
                level: 44,
                muted: true
            })
        );
        // An external display without volume control.
        assert_eq!(
            parse_mac_volume("output volume:missing value, output muted:missing value"),
            None
        );
        assert_eq!(
            parse_linux_volume("Volume: 0.36 [MUTED]\n"),
            Some(Volume {
                level: 36,
                muted: true
            })
        );
        assert_eq!(
            parse_linux_volume("Volume: 1.20"),
            Some(Volume {
                level: 100,
                muted: false
            })
        );
        assert_eq!(parse_linux_volume("nope"), None);
    }

    #[test]
    fn finds_the_wifi_device() {
        let ports = "\nHardware Port: Ethernet\nDevice: en5\nEthernet Address: x\n\nHardware Port: Wi-Fi\nDevice: en0\nEthernet Address: y\n";
        assert_eq!(parse_wifi_device(ports).as_deref(), Some("en0"));
        assert_eq!(
            parse_wifi_device("Hardware Port: Ethernet\nDevice: en5"),
            None
        );
    }

    #[cfg(unix)]
    #[test]
    fn ends_a_process_but_not_itself() {
        let mut child = Command::new("sleep").arg("30").spawn().expect("sleep");
        quit_process(child.id()).expect("quit");
        assert!(!child.wait().expect("wait").success());
        assert!(quit_process(std::process::id()).is_err());
        assert!(quit_process(1).is_err());
    }

    #[test]
    fn finds_an_apps_icon() {
        let dir = tempfile::tempdir().expect("tempdir");
        let app = dir.path().join("Demo.app");
        std::fs::create_dir_all(app.join("Contents/Resources")).expect("mkdir");
        std::fs::write(app.join("Contents/Resources/AppIcon.icns"), "x").expect("icon");
        let info = |icon: &str| {
            let text = format!("<?xml version=\"1.0\"?><plist version=\"1.0\"><dict><key>CFBundleIconFile</key><string>{icon}</string></dict></plist>");
            std::fs::write(app.join("Contents/Info.plist"), text).expect("plist");
            icon_file(&app)
        };
        assert!(info("AppIcon").is_some());
        assert!(info("AppIcon.icns").is_some());
        assert!(info("../../../etc/passwd").is_none());
        assert!(info("Missing").is_none());
    }
}
