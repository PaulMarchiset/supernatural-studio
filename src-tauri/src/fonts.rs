//! Polices installées : noms de famille lus dans la table `name` des fichiers
//! TrueType / OpenType (.ttf, .otf, .ttc) des dossiers de polices du système.
//! Pour le champ « Police » (recherche) ; le rendu passe ensuite par le nom de
//! famille CSS, que la WebView résout elle-même. Calculé une fois, gardé.

use std::collections::BTreeSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

static CACHE: OnceLock<Vec<String>> = OnceLock::new();

/// Familles installées, triées (sans doublon).
pub fn families() -> Vec<String> {
    CACHE.get_or_init(scan).clone()
}

fn font_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "windows")]
    {
        if let Some(w) = std::env::var_os("WINDIR") {
            dirs.push(PathBuf::from(w).join("Fonts"));
        }
        if let Some(l) = std::env::var_os("LOCALAPPDATA") {
            dirs.push(PathBuf::from(l).join("Microsoft").join("Windows").join("Fonts"));
        }
    }
    #[cfg(target_os = "macos")]
    {
        dirs.push(PathBuf::from("/System/Library/Fonts"));
        dirs.push(PathBuf::from("/System/Library/Fonts/Supplemental"));
        dirs.push(PathBuf::from("/Library/Fonts"));
        if let Some(h) = std::env::var_os("HOME") {
            dirs.push(PathBuf::from(h).join("Library").join("Fonts"));
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        dirs.push(PathBuf::from("/usr/share/fonts"));
        dirs.push(PathBuf::from("/usr/local/share/fonts"));
        if let Some(h) = std::env::var_os("HOME") {
            dirs.push(PathBuf::from(&h).join(".local/share/fonts"));
            dirs.push(PathBuf::from(&h).join(".fonts"));
        }
    }
    dirs
}

fn scan() -> Vec<String> {
    let mut names = BTreeSet::new();
    let mut stack: Vec<(PathBuf, usize)> = font_dirs().into_iter().map(|d| (d, 0)).collect();
    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                if depth < 3 {
                    stack.push((p, depth + 1));
                }
                continue;
            }
            let ext = p.extension().and_then(|x| x.to_str()).unwrap_or("").to_ascii_lowercase();
            if matches!(ext.as_str(), "ttf" | "otf" | "ttc" | "otc") {
                for n in file_families(&p) {
                    // Polices système cachées (« .SF NS ») : ignorées.
                    if !n.is_empty() && !n.starts_with('.') {
                        names.insert(n);
                    }
                }
            }
        }
    }
    names.into_iter().collect()
}

fn read_at<R: Read + Seek>(r: &mut R, offset: u64, len: usize) -> Option<Vec<u8>> {
    r.seek(SeekFrom::Start(offset)).ok()?;
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf).ok()?;
    Some(buf)
}

fn u16_at(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_be_bytes([*b.get(i)?, *b.get(i + 1)?]))
}

fn u32_at(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_be_bytes([*b.get(i)?, *b.get(i + 1)?, *b.get(i + 2)?, *b.get(i + 3)?]))
}

/// Familles d'un fichier (plusieurs pour une collection .ttc).
pub fn file_families(path: &Path) -> Vec<String> {
    let Ok(mut f) = File::open(path) else { return Vec::new() };
    let Some(head) = read_at(&mut f, 0, 12) else { return Vec::new() };
    let offsets: Vec<u64> = if &head[0..4] == b"ttcf" {
        let n = u32_at(&head, 8).unwrap_or(0).min(64) as usize;
        read_at(&mut f, 12, n * 4).map(|b| (0..n).filter_map(|i| u32_at(&b, i * 4).map(u64::from)).collect()).unwrap_or_default()
    } else {
        vec![0]
    };
    offsets.into_iter().filter_map(|o| face_family(&mut f, o)).collect()
}

/// Nom de famille d'une police à `offset` : famille typographique (16), sinon famille (1).
fn face_family<R: Read + Seek>(r: &mut R, offset: u64) -> Option<String> {
    let dir = read_at(r, offset, 12)?;
    let count = u16_at(&dir, 4)? as usize;
    let records = read_at(r, offset + 12, count.min(256) * 16)?;
    let name_off = (0..count.min(256)).find_map(|i| (&records[i * 16..i * 16 + 4] == b"name").then(|| u32_at(&records, i * 16 + 8)))??;
    let head = read_at(r, name_off as u64, 6)?;
    let n = u16_at(&head, 2)? as usize;
    let strings = name_off as u64 + u16_at(&head, 4)? as u64;
    let recs = read_at(r, name_off as u64 + 6, n.min(1024) * 12)?;
    // Meilleur candidat : nameID 16 avant 1 ; Windows anglais, puis Windows, puis Mac.
    let mut best: Option<(u32, u16, u16, u16)> = None;
    for i in 0..n.min(1024) {
        let b = &recs[i * 12..i * 12 + 12];
        let (platform, lang, name_id, len, off) = (u16_at(b, 0)?, u16_at(b, 4)?, u16_at(b, 6)?, u16_at(b, 8)?, u16_at(b, 10)?);
        if name_id != 1 && name_id != 16 {
            continue;
        }
        let score = match (platform, lang) {
            (3, 0x409) => 3,
            (3, _) => 2,
            (1, 0) => 1,
            _ => continue,
        } + if name_id == 16 { 10 } else { 0 };
        if best.is_none_or(|b| score > b.0) {
            best = Some((score, platform, len, off));
        }
    }
    let (_, platform, len, off) = best?;
    let raw = read_at(r, strings + off as u64, len as usize)?;
    let name = if platform == 3 {
        let units: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
        String::from_utf16_lossy(&units)
    } else {
        // Mac Roman : l'ASCII suffit pour les noms de famille courants.
        raw.iter().map(|&c| if c < 128 { c as char } else { '?' }).collect()
    };
    let name = name.trim().to_string();
    (!name.is_empty()).then_some(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Police minimale : en-tête, une table `name` avec un nom Windows (UTF-16BE).
    fn tiny_font(family: &str) -> Vec<u8> {
        let utf16: Vec<u8> = family.encode_utf16().flat_map(|u| u.to_be_bytes()).collect();
        let name_off = 12 + 16;
        let mut f = Vec::new();
        f.extend_from_slice(&[0, 1, 0, 0]); // sfnt 1.0
        f.extend_from_slice(&1u16.to_be_bytes()); // numTables
        f.extend_from_slice(&[0; 6]);
        f.extend_from_slice(b"name");
        f.extend_from_slice(&[0; 4]);
        f.extend_from_slice(&(name_off as u32).to_be_bytes());
        f.extend_from_slice(&0u32.to_be_bytes());
        // Table name : format, count, stringOffset, 1 enregistrement.
        f.extend_from_slice(&0u16.to_be_bytes());
        f.extend_from_slice(&1u16.to_be_bytes());
        f.extend_from_slice(&(6u16 + 12).to_be_bytes());
        for v in [3u16, 1, 0x409, 1, utf16.len() as u16, 0] {
            f.extend_from_slice(&v.to_be_bytes());
        }
        f.extend_from_slice(&utf16);
        f
    }

    #[test]
    fn reads_family_name() {
        let dir = std::env::temp_dir().join(format!("ss-fonts-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("t.ttf");
        std::fs::write(&p, tiny_font("Zoé Sans")).unwrap();
        assert_eq!(file_families(&p), vec!["Zoé Sans".to_string()]);
        std::fs::write(&p, b"pas une police").unwrap();
        assert!(file_families(&p).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
