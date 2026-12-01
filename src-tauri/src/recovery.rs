//! Copies de secours des projets non enregistrés, pour les récupérer après un
//! plantage ou une coupure. Un fichier par onglet modifié dans
//! `<données de l'app>/recovery/<id>.json` ; le front l'écrit régulièrement, le
//! supprime quand l'onglet est enregistré, fermé ou que l'on quitte, et relit
//! ceux qui restent au lancement suivant.

use std::path::{Path, PathBuf};

/// Identifiant d'un fichier de secours : lettres, chiffres, `-` et `_` (64 au plus).
fn checked_id(id: &str) -> Result<&str, String> {
    let ok = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok {
        Ok(id)
    } else {
        Err(format!("identifiant de secours invalide : {id:?}"))
    }
}

fn file(dir: &Path, id: &str) -> Result<PathBuf, String> {
    Ok(dir.join(format!("{}.json", checked_id(id)?)))
}

/// Écrit la copie `id` (fichier temporaire puis renommage : jamais de copie à moitié écrite).
pub fn write(dir: &Path, id: &str, contents: &str) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("dossier de secours : {e}"))?;
    let path = file(dir, id)?;
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, contents).map_err(|e| format!("copie de secours : {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("copie de secours : {e}"))
}

/// Supprime la copie `id` (absente : rien à faire).
pub fn remove(dir: &Path, id: &str) -> Result<(), String> {
    match std::fs::remove_file(file(dir, id)?) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("copie de secours : {e}")),
    }
}

/// Copies présentes : (id, contenu), des plus anciennes aux plus récentes.
pub fn list(dir: &Path) -> Result<Vec<(String, String)>, String> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Ok(Vec::new()) };
    let mut found: Vec<(std::time::SystemTime, String, String)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Some(id) = path.file_stem().and_then(|s| s.to_str()).filter(|s| checked_id(s).is_ok()) else { continue };
        let Ok(contents) = std::fs::read_to_string(&path) else { continue };
        let modified = entry.metadata().and_then(|m| m.modified()).unwrap_or(std::time::UNIX_EPOCH);
        found.push((modified, id.to_string(), contents));
    }
    found.sort_by_key(|f| f.0);
    Ok(found.into_iter().map(|(_, id, c)| (id, c)).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_list_remove() {
        let dir = std::env::temp_dir().join(format!("ss-recovery-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        assert!(list(&dir).unwrap().is_empty(), "dossier absent : rien");
        write(&dir, "a1-tab1", "{\"x\":1}").unwrap();
        write(&dir, "a1-tab1", "{\"x\":2}").unwrap();
        write(&dir, "a1-tab2", "{}").unwrap();
        let mut all = list(&dir).unwrap();
        all.sort();
        assert_eq!(all, vec![("a1-tab1".into(), "{\"x\":2}".into()), ("a1-tab2".into(), "{}".into())]);
        remove(&dir, "a1-tab1").unwrap();
        remove(&dir, "a1-tab1").unwrap();
        assert_eq!(list(&dir).unwrap().len(), 1);
        assert!(write(&dir, "../evil", "x").is_err());
        assert!(remove(&dir, "a/b").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
