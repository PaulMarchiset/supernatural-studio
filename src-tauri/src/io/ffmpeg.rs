//! Localisation et lancement de ffmpeg / ffprobe (processus « sidecar »).
//!
//! Ordre de recherche : variable d'environnement, à côté de l'exécutable
//! (version installée : Tauri y copie `bundle.externalBin` sans le suffixe de
//! cible), `src-tauri/binaries/` (développement), dossiers Homebrew (macOS :
//! une app lancée du Finder n'hérite pas du PATH du terminal), puis le PATH.

use std::path::PathBuf;
use std::process::Command;

/// Cible de compilation (ex. `x86_64-pc-windows-msvc`), fournie par build.rs.
const TARGET: &str = env!("CFX_TARGET_TRIPLE");

fn candidates(name: &str) -> Vec<PathBuf> {
    let exe_name = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    let sidecar_names = [
        format!("{name}-{TARGET}{}", std::env::consts::EXE_SUFFIX),
        format!("{name}-universal-apple-darwin"),
    ];
    let mut out = Vec::new();
    let dirs = std::env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(|d| d.to_path_buf()))
        .into_iter()
        .chain([PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries")]);
    for dir in dirs {
        out.push(dir.join(&exe_name));
        out.extend(sidecar_names.iter().map(|s| dir.join(s)));
    }
    if cfg!(target_os = "macos") {
        out.push(PathBuf::from("/opt/homebrew/bin").join(name));
        out.push(PathBuf::from("/usr/local/bin").join(name));
    }
    out
}

fn locate(name: &str, env_var: &str) -> PathBuf {
    if let Ok(p) = std::env::var(env_var) {
        let p = PathBuf::from(p);
        if p.exists() {
            return p;
        }
    }
    candidates(name).into_iter().find(|p| p.is_file()).unwrap_or_else(|| PathBuf::from(name))
}

pub fn ffmpeg() -> Command {
    command(locate("ffmpeg", "CREATIVE_FX_FFMPEG"))
}

pub fn ffprobe() -> Command {
    command(locate("ffprobe", "CREATIVE_FX_FFPROBE"))
}

fn command(path: PathBuf) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

pub fn not_found_hint(e: std::io::Error) -> String {
    format!(
        "ffmpeg introuvable ({e}). Réinstaller Supernatural Studio, ou installer ffmpeg (Windows : winget install Gyan.FFmpeg ; macOS : brew install ffmpeg) ou définir CREATIVE_FX_FFMPEG / CREATIVE_FX_FFPROBE."
    )
}
