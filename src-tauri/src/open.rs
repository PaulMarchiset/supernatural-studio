//! Fichiers ouverts depuis le système : double-clic sur un .pmx, « Ouvrir
//! avec » sur une image ou une vidéo (Windows : arguments de la ligne de
//! commande ; macOS : événement `Opened`).
//!
//! Une seule instance : si l'app tourne déjà, le système relance l'exécutable
//! avec le fichier ; le plugin single-instance renvoie ces arguments à
//! l'instance existante (un onglet par fichier) au lieu d'ouvrir une 2e fenêtre.
//!
//! Le front peut ne pas encore écouter (démarrage) : les chemins attendent
//! dans `OpenQueue` ; l'événement `open-paths` prévient le front, qui les
//! récupère avec la commande `open_paths_take`.

use std::path::Path;
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct OpenQueue(Mutex<Vec<String>>);

/// Arguments qui désignent des fichiers existants (les options `-x` sont ignorées).
pub fn file_args<I: IntoIterator<Item = String>>(args: I) -> Vec<String> {
    args.into_iter().filter(|a| !a.starts_with('-') && Path::new(a).is_file()).collect()
}

/// Met les chemins en attente et prévient le front.
pub fn deliver(app: &AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    if let Ok(mut q) = app.state::<OpenQueue>().0.lock() {
        q.extend(paths);
    }
    let _ = app.emit("open-paths", ());
}

/// Ramène la fenêtre au premier plan (fichier ouvert depuis le système).
pub fn focus_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Chemins en attente (vidés à la lecture).
#[tauri::command]
pub fn open_paths_take(queue: tauri::State<'_, OpenQueue>) -> Vec<String> {
    queue.0.lock().map(|mut q| std::mem::take(&mut *q)).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_existing_files_only() {
        let me = file!().to_string();
        let here = std::env::current_dir().unwrap().join(&me);
        let here = here.to_string_lossy().into_owned();
        let got = file_args(vec!["--flag".into(), here.clone(), "C:/absent/x.jpg".into(), ".".into()]);
        assert_eq!(got, vec![here]);
    }
}
