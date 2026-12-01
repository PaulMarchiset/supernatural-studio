//! Paquets de projet `.pmp` et médias déplacés.
//!
//! Un `.pmp` est un zip (sans compression : photos et vidéos le sont déjà)
//! qui contient `project.pmx` et ses médias sous `media/`. Les chemins du
//! projet y sont relatifs (`media/…`), sans rien de la machine de l'auteur.
//! L'ouvrir le décompresse dans un dossier à côté du fichier, puis le front
//! ouvre `project.pmx`.
//!
//! Médias déplacés : `exist` vérifie des chemins, `find_by_name` cherche des
//! fichiers par leur nom dans des dossiers (et leurs sous-dossiers, profondeur
//! et nombre d'entrées bornés).

use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

/// Nom du projet dans le paquet.
pub const PROJECT_ENTRY: &str = "project.pmx";

/// Écrit le paquet `dest` : le projet (texte) puis chaque fichier `(source, nom dans le paquet)`.
/// Écrit à côté puis renomme : jamais de paquet à moitié écrit à la place d'un bon.
pub fn write(dest: &Path, project: &str, files: &[(PathBuf, String)]) -> Result<(), String> {
    for (_, name) in files {
        if !safe_entry(name) {
            return Err(format!("nom invalide dans le paquet : {name:?}"));
        }
    }
    let tmp = dest.with_extension("pmp.tmp");
    let result = (|| -> Result<(), String> {
        let out = BufWriter::new(File::create(&tmp).map_err(|e| format!("{} : {e}", tmp.display()))?);
        let mut zip = ZipWriter::new(out);
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zip.start_file(PROJECT_ENTRY, stored).map_err(|e| e.to_string())?;
        zip.write_all(project.as_bytes()).map_err(|e| e.to_string())?;
        for (src, name) in files {
            let mut f = File::open(src).map_err(|e| format!("{} : {e}", src.display()))?;
            let size = f.metadata().map(|m| m.len()).unwrap_or(0);
            // Au-delà de 4 Go (vidéos) : entrées zip64.
            zip.start_file(name.as_str(), stored.large_file(size >= u32::MAX as u64)).map_err(|e| e.to_string())?;
            std::io::copy(&mut f, &mut zip).map_err(|e| format!("{} : {e}", src.display()))?;
        }
        let mut out = zip.finish().map_err(|e| e.to_string())?;
        out.flush().map_err(|e| e.to_string())
    })();
    if let Err(e) = result {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    std::fs::rename(&tmp, dest).map_err(|e| format!("{} : {e}", dest.display()))
}

/// Nom d'entrée sûr : relatif, sans `..`, sans lecteur ni caractère de contrôle.
fn safe_entry(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('/')
        && !name.starts_with('\\')
        && !name.contains(':')
        && !name.chars().any(|c| c.is_control())
        && name.split(['/', '\\']).all(|part| !part.is_empty() && part != "." && part != "..")
}

/// Dossier libre à côté du paquet : `<nom>`, sinon `<nom> (2)`, `<nom> (3)`…
pub fn unpack_dir(package: &Path) -> PathBuf {
    let parent = package.parent().unwrap_or(Path::new("."));
    let stem = package.file_stem().and_then(|s| s.to_str()).unwrap_or("Projet").to_string();
    let mut dir = parent.join(&stem);
    let mut n = 2;
    while dir.exists() {
        dir = parent.join(format!("{stem} ({n})"));
        n += 1;
    }
    dir
}

/// Décompresse le paquet dans un dossier neuf à côté de lui ; renvoie le chemin du projet.
pub fn unpack(package: &Path) -> Result<PathBuf, String> {
    let file = File::open(package).map_err(|e| format!("{} : {e}", package.display()))?;
    let mut zip = ZipArchive::new(file).map_err(|e| format!("paquet illisible : {e}"))?;
    let dir = unpack_dir(package);
    let mut project = None;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        // Chemin dans le dossier uniquement (pas de « ../ » ni de chemin absolu).
        let Some(rel) = entry.enclosed_name() else { return Err(format!("entrée refusée dans le paquet : {:?}", entry.name())) };
        let out = dir.join(&rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(p) = out.parent() {
            std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        let mut f = BufWriter::new(File::create(&out).map_err(|e| format!("{} : {e}", out.display()))?);
        std::io::copy(&mut entry, &mut f).map_err(|e| format!("{} : {e}", out.display()))?;
        f.flush().map_err(|e| e.to_string())?;
        if rel == Path::new(PROJECT_ENTRY) {
            project = Some(out);
        }
    }
    project.ok_or_else(|| format!("{PROJECT_ENTRY} absent du paquet"))
}

/// Pour chaque chemin : le fichier existe-t-il ?
pub fn exist(paths: &[PathBuf]) -> Vec<bool> {
    paths.iter().map(|p| p.is_file()).collect()
}

/// Profondeur et nombre d'entrées maximum parcourus par `find_by_name`.
const MAX_DEPTH: usize = 4;
const MAX_ENTRIES: usize = 50_000;

/// Cherche chaque nom de fichier (sans tenir compte de la casse) dans `roots`
/// et leurs sous-dossiers ; le premier trouvé pour chaque nom, sinon None.
pub fn find_by_name(roots: &[PathBuf], names: &[String]) -> Vec<Option<PathBuf>> {
    let wanted: Vec<String> = names.iter().map(|n| n.to_lowercase()).collect();
    let mut found: Vec<Option<PathBuf>> = vec![None; names.len()];
    let mut budget = MAX_ENTRIES;
    let mut stack: Vec<(PathBuf, usize)> = roots.iter().map(|r| (r.clone(), 0)).collect();
    // Largeur d'abord (pile inversée par niveau) : les fichiers proches gagnent.
    let mut next: Vec<(PathBuf, usize)> = Vec::new();
    while !stack.is_empty() && found.iter().any(|f| f.is_none()) {
        for (dir, depth) in stack.drain(..) {
            let Ok(entries) = std::fs::read_dir(&dir) else { continue };
            for entry in entries.flatten() {
                if budget == 0 {
                    return found;
                }
                budget -= 1;
                let path = entry.path();
                let Ok(kind) = entry.file_type() else { continue };
                if kind.is_dir() {
                    let hidden = path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with('.'));
                    if depth < MAX_DEPTH && !hidden {
                        next.push((path, depth + 1));
                    }
                } else if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    let lower = name.to_lowercase();
                    for (i, w) in wanted.iter().enumerate() {
                        if found[i].is_none() && *w == lower {
                            found[i] = Some(path.clone());
                        }
                    }
                }
            }
        }
        std::mem::swap(&mut stack, &mut next);
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ss-package-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn pack_then_unpack() {
        let dir = scratch("pack");
        let photo = dir.join("photo.jpg");
        std::fs::write(&photo, b"\xff\xd8 pixels").unwrap();
        let pkg = dir.join("Affiche.pmp");
        write(&pkg, "{\"version\":3}", &[(photo.clone(), "media/photo.jpg".into())]).unwrap();
        assert!(!dir.join("Affiche.pmp.tmp").exists());

        let pmx = unpack(&pkg).unwrap();
        assert_eq!(pmx, dir.join("Affiche").join(PROJECT_ENTRY));
        assert_eq!(std::fs::read_to_string(&pmx).unwrap(), "{\"version\":3}");
        assert_eq!(std::fs::read(dir.join("Affiche/media/photo.jpg")).unwrap(), b"\xff\xd8 pixels");
        // Rouvrir : nouveau dossier, l'ancien n'est pas écrasé.
        assert_eq!(unpack(&pkg).unwrap(), dir.join("Affiche (2)").join(PROJECT_ENTRY));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_unsafe_names() {
        let dir = scratch("unsafe");
        let src = dir.join("a.jpg");
        std::fs::write(&src, b"x").unwrap();
        for bad in ["../a.jpg", "/a.jpg", "C:/a.jpg", "media/../../a.jpg", ""] {
            assert!(write(&dir.join("x.pmp"), "{}", &[(src.clone(), bad.into())]).is_err(), "{bad}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn finds_files_by_name() {
        let dir = scratch("find");
        std::fs::create_dir_all(dir.join("a/b")).unwrap();
        std::fs::write(dir.join("a/b/IMG_1.JPG"), b"x").unwrap();
        std::fs::write(dir.join("clip.mp4"), b"x").unwrap();
        let r = find_by_name(&[dir.clone()], &["img_1.jpg".into(), "clip.mp4".into(), "absent.png".into()]);
        assert_eq!(r[0].as_deref(), Some(dir.join("a/b/IMG_1.JPG").as_path()));
        assert_eq!(r[1].as_deref(), Some(dir.join("clip.mp4").as_path()));
        assert_eq!(r[2], None);
        assert_eq!(exist(&[dir.join("clip.mp4"), dir.join("absent.png")]), vec![true, false]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
