//! Backend Supernatural Studio.
//!
//! - `io/`       : décodage (images, RAW), vidéo (ffmpeg), export
//! - `cpu/`      : algorithmes CPU des effets, via un registre auto-alimenté
//! - `analysis`  : analyses d'une vidéo entière (suivi de points…)
//! - `commands`  : couche Tauri fine
//! - `open`      : fichiers ouverts depuis le système (double-clic, « Ouvrir avec »)
//! - `state`     : caches et sessions partagés

pub mod analysis;
pub mod commands;
pub mod cpu;
pub mod io;
pub mod open;
pub mod state;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // En premier : une 2e instance lancée avec un fichier le transmet à celle-ci et se ferme.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            open::deliver(app, open::file_args(argv.into_iter().skip(1)));
            open::focus_main(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(state::AppState::new())
        .manage(open::OpenQueue::default())
        .setup(|app| {
            // Fichier passé au lancement (Windows : double-clic, « Ouvrir avec »).
            open::deliver(app.handle(), open::file_args(std::env::args().skip(1)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::media_probe,
            commands::media_info,
            commands::image_preview,
            commands::image_decode,
            commands::video_open,
            commands::video_seek,
            commands::video_next_frame,
            commands::video_close,
            commands::export_image,
            commands::export_video_begin,
            commands::export_video_frame,
            commands::export_video_finish,
            commands::cpu_list,
            commands::cpu_run,
            commands::text_read,
            commands::text_write,
            commands::log_frontend,
            commands::reveal_path,
            commands::open_url,
            commands::analysis_run,
            commands::analysis_cancel,
            commands::analysis_stream_begin,
            commands::analysis_stream_frame,
            commands::analysis_stream_finish,
            commands::analysis_stream_cancel,
            open::open_paths_take,
        ])
        .build(tauri::generate_context!())
        .expect("erreur au lancement de Supernatural Studio")
        .run(|_app, _event| {
            // macOS : fichiers ouverts depuis le Finder (double-clic, « Ouvrir avec », glisser sur l'icône).
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                let paths = urls.iter().filter_map(|u| u.to_file_path().ok()).map(|p| p.to_string_lossy().into_owned()).collect();
                open::deliver(_app, paths);
            }
        });
}
