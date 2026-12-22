//! Git over the network — clone, fetch, pull, push — through the installed
//! `git`, so the user's own credentials, SSH keys and settings apply.
//! Nothing here ever prompts: a missing credential is an error that says
//! what to do.

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use regex::Regex;
use serde::Serialize;

use crate::engine::desktop;
use crate::engine::error::AetherError;

/// How far a running operation is, from git's own progress lines.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct GitProgress {
    /// The job the caller named.
    pub id: String,
    /// e.g. `Receiving objects`.
    pub text: String,
    pub percent: Option<u8>,
}

/// Running operations by id, so they can be stopped.
#[derive(Default)]
pub struct GitJobs(Mutex<HashMap<String, Arc<AtomicBool>>>);

impl GitJobs {
    /// Register a job; fails while one with the same id runs.
    fn begin(&self, id: &str) -> Result<Arc<AtomicBool>, AetherError> {
        let mut jobs = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if jobs.contains_key(id) {
            return Err(AetherError::Message(
                "Git is still busy with this project.".into(),
            ));
        }
        let cancel = Arc::new(AtomicBool::new(false));
        jobs.insert(id.to_owned(), cancel.clone());
        Ok(cancel)
    }

    fn end(&self, id: &str) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
    }

    /// Stop a job; returns whether one was running.
    pub fn cancel(&self, id: &str) -> bool {
        let jobs = self.0.lock().unwrap_or_else(|e| e.into_inner());
        jobs.get(id)
            .map(|flag| flag.store(true, Ordering::SeqCst))
            .is_some()
    }

    /// Run `git args` in `dir`, reporting progress, until it ends or is
    /// cancelled. Returns what git printed.
    pub fn run(
        &self,
        id: &str,
        dir: &Path,
        args: &[&str],
        on_progress: impl FnMut(GitProgress),
    ) -> Result<String, AetherError> {
        let cancel = self.begin(id)?;
        let result = run_git(id, dir, args, &cancel, on_progress);
        self.end(id);
        result
    }
}

/// Turn what someone pastes into a clone address: an `https`/`ssh` URL,
/// `git@host:owner/repo`, a page of a repository on GitHub, or `owner/repo`.
pub fn clone_url(input: &str) -> Result<String, AetherError> {
    let text = input.trim().trim_end_matches('/');
    let invalid = || {
        AetherError::Message(format!(
            "“{text}” is no repository address. Paste a link such as https://github.com/owner/repo."
        ))
    };
    if text.is_empty() || text.starts_with('-') || text.chars().any(|c| c.is_control() || c == ' ')
    {
        return Err(invalid());
    }
    let part = r"[A-Za-z0-9_][A-Za-z0-9._-]*";
    let matches = |pattern: String| Regex::new(&pattern).is_ok_and(|r| r.is_match(text));
    if matches(format!("^{part}/{part}$")) {
        return Ok(format!(
            "https://github.com/{}.git",
            text.trim_end_matches(".git")
        ));
    }
    if matches(format!(r"^{part}@{part}:[A-Za-z0-9_/~][^\s]*$")) {
        return Ok(text.to_owned());
    }
    let url = url::Url::parse(text).map_err(|_| invalid())?;
    if !matches!(url.scheme(), "https" | "http" | "ssh") || url.host_str().is_none() {
        return Err(invalid());
    }
    // A page inside a GitHub repository (…/tree/main, …/issues/3).
    if url.host_str() == Some("github.com") && url.scheme() != "ssh" {
        let mut parts = url.path_segments().into_iter().flatten();
        return match (parts.next(), parts.next()) {
            (Some(owner), Some(repo)) if !owner.is_empty() && !repo.is_empty() => Ok(format!(
                "https://github.com/{owner}/{}.git",
                repo.trim_end_matches(".git")
            )),
            _ => Err(invalid()),
        };
    }
    Ok(text.to_owned())
}

/// The folder name a clone gets: the last part of its address.
pub fn repo_name(url: &str) -> Option<String> {
    let name = url
        .trim_end_matches('/')
        .rsplit(['/', ':'])
        .next()?
        .trim_end_matches(".git")
        .to_owned();
    (!name.is_empty() && !name.starts_with('.')).then_some(name)
}

/// The web page of a remote (`git@github.com:a/b.git` → `https://github.com/a/b`).
pub fn web_url(remote: &str) -> Option<String> {
    let remote = remote.trim().trim_end_matches('/').trim_end_matches(".git");
    if let Ok(url) = url::Url::parse(remote) {
        let host = url.host_str()?;
        return matches!(url.scheme(), "https" | "http" | "ssh")
            .then(|| format!("https://{host}{}", url.path()));
    }
    let (login, path) = remote.split_once(':')?;
    let host = login.rsplit('@').next()?;
    (host.contains('.') && !path.is_empty()).then(|| format!("https://{host}/{path}"))
}

/// The folder a clone of `url` into `parent` creates; it must not exist yet.
pub fn clone_target(url: &str, parent: &Path) -> Result<PathBuf, AetherError> {
    let name = repo_name(url)
        .ok_or_else(|| AetherError::Message("The address has no repository name.".into()))?;
    let target = parent.join(&name);
    if target.exists() {
        return Err(AetherError::Message(format!(
            "There is already a folder “{name}” in {}.",
            parent.display()
        )));
    }
    Ok(target)
}

/// `Receiving objects:  45% (450/1000), 1.2 MiB | …` → text and percent.
fn parse_progress(id: &str, line: &str) -> Option<GitProgress> {
    let line = line.trim().trim_start_matches("remote: ");
    let (text, rest) = line.split_once(':')?;
    let percent = rest.trim_start().split('%').next()?.parse::<u8>().ok()?;
    Some(GitProgress {
        id: id.to_owned(),
        text: text.to_owned(),
        percent: Some(percent.min(100)),
    })
}

fn run_git(
    id: &str,
    dir: &Path,
    args: &[&str],
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(GitProgress),
) -> Result<String, AetherError> {
    let mut cmd = Command::new("git");
    desktop::hide_console(&mut cmd);
    cmd.args(args)
        .current_dir(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // A locked SSH key would wait for a passphrase nobody can type. Someone's
    // own ssh command stays as it is.
    if std::env::var_os("GIT_SSH_COMMAND").is_none() && !has_own_ssh_command(dir) {
        cmd.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            AetherError::Message("Git is not installed on this computer.".into())
        } else {
            AetherError::Io(e)
        }
    })?;

    let (send, lines) = mpsc::channel::<String>();
    let readers = [
        child
            .stdout
            .take()
            .map(|s| Box::new(s) as Box<dyn Read + Send>),
        child
            .stderr
            .take()
            .map(|s| Box::new(s) as Box<dyn Read + Send>),
    ]
    .into_iter()
    .flatten()
    .map(|stream| {
        let send = send.clone();
        std::thread::spawn(move || read_lines(stream, &send))
    })
    .collect::<Vec<_>>();
    drop(send);

    let mut output = String::new();
    let mut cancelled = false;
    // Ends when git (and everything it started) has closed its output.
    loop {
        if !cancelled && cancel.load(Ordering::SeqCst) {
            cancelled = true;
            kill(&mut child);
        }
        match lines.recv_timeout(Duration::from_millis(100)) {
            Ok(line) => match parse_progress(id, &line) {
                Some(progress) => on_progress(progress),
                None => {
                    output.push_str(line.trim_end());
                    output.push('\n');
                }
            },
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    for reader in readers {
        let _ = reader.join();
    }
    let status = child.wait().map_err(AetherError::Io)?;
    if cancelled {
        return Err(AetherError::Message("Stopped.".into()));
    }
    if status.success() {
        Ok(output.trim().to_owned())
    } else {
        Err(AetherError::Message(explain(&output)))
    }
}

fn has_own_ssh_command(dir: &Path) -> bool {
    let mut cmd = Command::new("git");
    desktop::hide_console(&mut cmd);
    cmd.args(["config", "--get", "core.sshCommand"])
        .current_dir(dir)
        .output()
        .is_ok_and(|o| o.status.success())
}

/// Split a stream at `\n` and at the `\r` git redraws its progress with.
fn read_lines(mut stream: impl Read, send: &mpsc::Sender<String>) {
    let mut buffer = [0u8; 4096];
    let mut line = Vec::new();
    while let Ok(n) = stream.read(&mut buffer) {
        if n == 0 {
            break;
        }
        for byte in &buffer[..n] {
            if matches!(byte, b'\n' | b'\r') {
                if !line.is_empty() {
                    let _ = send.send(String::from_utf8_lossy(&line).into_owned());
                    line.clear();
                }
            } else {
                line.push(*byte);
            }
        }
    }
    if !line.is_empty() {
        let _ = send.send(String::from_utf8_lossy(&line).into_owned());
    }
}

/// End git and the transport helpers it started.
fn kill(child: &mut std::process::Child) {
    #[cfg(unix)]
    // SAFETY: `killpg` has no memory-safety preconditions; the pid is the
    // leader of the group we spawned with `process_group(0)`.
    unsafe {
        libc::killpg(child.id() as libc::pid_t, libc::SIGKILL);
    }
    let _ = child.kill();
}

/// What went wrong, in words that say what to do.
fn explain(output: &str) -> String {
    let text = output.to_lowercase();
    let has = |needles: &[&str]| needles.iter().any(|n| text.contains(n));
    if has(&[
        "could not read username",
        "authentication failed",
        "permission denied (publickey",
        "terminal prompts disabled",
        "invalid username or password",
    ]) {
        return "The server wants you to sign in. Run `gh auth login` (or your usual git login) once in the terminal, then try again.".into();
    }
    if has(&[
        "repository not found",
        "does not appear to be a git repository",
    ]) {
        return "This repository does not exist, or your account cannot see it.".into();
    }
    if has(&[
        "could not resolve host",
        "unable to access",
        "timed out",
        "network is unreachable",
    ]) {
        return "The server cannot be reached. Check your connection.".into();
    }
    if has(&[
        "not possible to fast-forward",
        "divergent branches",
        "need to specify how to reconcile",
    ]) {
        return "Your branch and the server's have both moved on. Pull with rebase to put your commits on top.".into();
    }
    if has(&["[rejected]", "non-fast-forward", "fetch first"]) {
        return "The server has commits you do not have yet. Pull first, then push.".into();
    }
    if has(&["would be overwritten by"]) {
        return "Some of your uncommitted changes are in the way. Commit them first.".into();
    }
    if has(&["conflict"]) {
        return "Your commits and the new ones change the same lines. Resolve the conflicts in the editor or the terminal, then continue.".into();
    }
    if has(&[
        "no tracking information",
        "no upstream",
        "has no upstream branch",
    ]) {
        return "This branch does not exist on the server yet. Push it first.".into();
    }
    let lines: Vec<&str> = output
        .lines()
        .map(|l| {
            l.trim_start_matches("fatal: ")
                .trim_start_matches("error: ")
        })
        .filter(|l| !l.trim().is_empty() && !l.starts_with("hint:"))
        .collect();
    match lines.last() {
        Some(line) => (*line).to_owned(),
        None => "Git stopped without saying why.".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn git(dir: &Path, args: &[&str]) {
        let status = Command::new("git")
            .args([
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "-c",
                "init.defaultBranch=main",
            ])
            .args(args)
            .current_dir(dir)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .expect("git runs");
        assert!(status.success(), "git {args:?}");
    }

    fn commit(dir: &Path, file: &str, text: &str) {
        std::fs::write(dir.join(file), text).expect("write");
        git(dir, &["add", "."]);
        git(dir, &["commit", "-m", file]);
    }

    /// A bare "server" with one commit and a clone of it.
    fn server_and_clone(root: &Path) -> (PathBuf, PathBuf) {
        let seed = root.join("seed");
        let server = root.join("server.git");
        let clone = root.join("clone");
        std::fs::create_dir(&seed).expect("seed");
        git(&seed, &["init"]);
        commit(&seed, "a.txt", "one");
        git(root, &["clone", "--bare", "seed", "server.git"]);
        git(root, &["clone", "server.git", "clone"]);
        (server, clone)
    }

    #[test]
    fn understands_what_people_paste() {
        let ok = |s: &str| clone_url(s).expect(s);
        assert_eq!(
            ok("rust-lang/rust"),
            "https://github.com/rust-lang/rust.git"
        );
        assert_eq!(
            ok(" https://github.com/tauri-apps/tauri/issues/12 "),
            "https://github.com/tauri-apps/tauri.git"
        );
        assert_eq!(
            ok("https://github.com/a/b.git/"),
            "https://github.com/a/b.git"
        );
        assert_eq!(
            ok("git@gitlab.com:group/app.git"),
            "git@gitlab.com:group/app.git"
        );
        assert_eq!(ok("ssh://git@host.dev/x/y"), "ssh://git@host.dev/x/y");
        for bad in [
            "",
            "--upload-pack=evil",
            "ext::sh -c evil",
            "file:///etc",
            "/local/path",
            "https://github.com/onlyowner",
            "a b/c",
            "-x/y",
        ] {
            assert!(clone_url(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn names_and_pages_of_remotes() {
        assert_eq!(repo_name("https://github.com/a/b.git"), Some("b".into()));
        assert_eq!(repo_name("git@host:b.git"), Some("b".into()));
        assert_eq!(repo_name("https://x/.."), None);
        let page = Some("https://github.com/a/b".to_owned());
        assert_eq!(web_url("git@github.com:a/b.git"), page);
        assert_eq!(web_url("https://github.com/a/b.git"), page);
        assert_eq!(web_url("ssh://git@github.com/a/b"), page);
        assert_eq!(web_url("https://user:token@github.com/a/b"), page);
        assert_eq!(web_url("/srv/git/b.git"), None);
    }

    #[test]
    fn reads_progress_lines() {
        let progress = parse_progress("x", "remote: Compressing objects:  45% (9/20)").expect("p");
        assert_eq!(progress.text, "Compressing objects");
        assert_eq!(progress.percent, Some(45));
        assert!(parse_progress("x", "fatal: repository not found").is_none());
        assert!(parse_progress("x", "Cloning into 'b'...").is_none());
    }

    #[test]
    fn pulls_and_pushes() {
        let root = tempfile::tempdir().expect("tempdir");
        let (server, clone) = server_and_clone(root.path());
        let jobs = GitJobs::default();

        commit(&clone, "b.txt", "two");
        jobs.run("p", &clone, &["push", "--progress"], |_| {})
            .expect("push");

        git(root.path(), &["clone", "server.git", "other"]);
        let other = root.path().join("other");
        assert!(other.join("b.txt").exists());
        commit(&other, "c.txt", "three");
        git(&other, &["push"]);
        jobs.run("p", &clone, &["pull", "--ff-only"], |_| {})
            .expect("pull");
        assert!(clone.join("c.txt").exists());

        // Both sides moved on: pushing and fast-forwarding say what to do.
        commit(&other, "d.txt", "four");
        git(&other, &["push"]);
        commit(&clone, "e.txt", "five");
        let push = jobs.run("p", &clone, &["push"], |_| {}).unwrap_err();
        assert!(push.to_string().contains("Pull first"), "{push}");
        let pull = jobs
            .run("p", &clone, &["pull", "--ff-only"], |_| {})
            .unwrap_err();
        assert!(pull.to_string().contains("rebase"), "{pull}");
        drop(server);
    }

    #[test]
    fn a_job_can_be_stopped_and_runs_once() {
        let root = tempfile::tempdir().expect("tempdir");
        git(root.path(), &["init"]);
        let jobs = Arc::new(GitJobs::default());
        assert!(!jobs.cancel("slow"));
        let started = std::time::Instant::now();
        let worker = {
            let (jobs, dir) = (jobs.clone(), root.path().to_path_buf());
            std::thread::spawn(move || {
                jobs.run(
                    "slow",
                    &dir,
                    &["-c", "alias.wait=!sleep 30", "wait"],
                    |_| {},
                )
            })
        };
        while !jobs.cancel("slow") {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(jobs
            .run("slow", root.path(), &["status"], |_| {})
            .unwrap_err()
            .to_string()
            .contains("busy"));
        let error = worker.join().expect("join").unwrap_err();
        assert!(error.to_string().contains("Stopped"), "{error}");
        assert!(started.elapsed() < Duration::from_secs(10));
        assert!(!jobs.cancel("slow"));
    }

    #[test]
    fn explains_failures() {
        let text = |s: &str| explain(s);
        assert!(
            text("fatal: could not read Username for 'https://github.com'").contains("sign in")
        );
        assert!(text("remote: Repository not found.").contains("does not exist"));
        assert!(text("fatal: unable to access: Could not resolve host: x").contains("connection"));
        assert_eq!(text("hint: x\nfatal: something odd\n"), "something odd");
    }
}
