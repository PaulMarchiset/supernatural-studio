//! Journal de l'app (bêta) : messages du front (erreurs, états, GPU…) écrits
//! dans `<journaux de l'app>/supernatural-studio.log`, horodatés en UTC. Au-delà
//! de 2 Mo, l'ancien journal devient `.old.log` (un seul gardé). Aide → Journal
//! le montre dans l'explorateur, pour l'envoyer en cas de souci.
//! Il contient des chemins de fichiers : c'est la personne qui décide de l'envoyer.

use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_BYTES: u64 = 2 * 1024 * 1024;

pub struct Journal {
    path: PathBuf,
    file: Mutex<Option<File>>,
}

impl Journal {
    /// Ouvre (ou crée) le journal dans `dir` ; écrit une ligne de démarrage.
    pub fn open(dir: &Path) -> Journal {
        let path = dir.join("supernatural-studio.log");
        let _ = std::fs::create_dir_all(dir);
        rotate(&path);
        let file = OpenOptions::new().create(true).append(true).open(&path).ok();
        let j = Journal { path, file: Mutex::new(file) };
        j.write(
            "info",
            &format!("— démarrage Supernatural Studio {} ({} {})", env!("CARGO_PKG_VERSION"), std::env::consts::OS, std::env::consts::ARCH),
        );
        j
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn write(&self, level: &str, message: &str) {
        let line = format!("{} [{level}] {}\n", timestamp(SystemTime::now()), message.replace('\n', "\n    "));
        if let Ok(mut f) = self.file.lock() {
            if let Some(f) = f.as_mut() {
                let _ = f.write_all(line.as_bytes());
            }
        }
    }
}

/// Journal trop gros : renommé en `.old.log` (remplace le précédent).
fn rotate(path: &Path) {
    if std::fs::metadata(path).map(|m| m.len() > MAX_BYTES).unwrap_or(false) {
        let _ = std::fs::rename(path, path.with_extension("old.log"));
    }
}

/// « AAAA-MM-JJ HH:MM:SS » en UTC (sans dépendance de date).
fn timestamp(t: SystemTime) -> String {
    let secs = t.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let (days, rem) = (secs / 86_400, secs % 86_400);
    // Jours → date civile (algorithme de Howard Hinnant).
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02}", rem / 3600, (rem / 60) % 60, rem % 60)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn dates_utc() {
        assert_eq!(timestamp(UNIX_EPOCH), "1970-01-01 00:00:00");
        assert_eq!(timestamp(UNIX_EPOCH + Duration::from_secs(951_782_400)), "2000-02-29 00:00:00");
        assert_eq!(timestamp(UNIX_EPOCH + Duration::from_secs(1_796_083_199)), "2026-11-30 23:59:59");
    }

    #[test]
    fn writes_lines() {
        let dir = std::env::temp_dir().join(format!("ss-journal-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let j = Journal::open(&dir);
        j.write("error", "un\ndeux");
        let text = std::fs::read_to_string(j.path()).unwrap();
        assert!(text.contains("démarrage Supernatural Studio"));
        assert!(text.contains("[error] un\n    deux\n"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
