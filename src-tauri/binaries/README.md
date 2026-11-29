# ffmpeg

L'app cherche `ffmpeg` et `ffprobe` dans cet ordre (`src-tauri/src/io/ffmpeg.rs`) :

1. les variables d'environnement `CREATIVE_FX_FFMPEG` / `CREATIVE_FX_FFPROBE` ;
2. à côté de l'exécutable de l'app (version installée : ffmpeg embarqué) ;
3. ce dossier (`src-tauri/binaries/`), nommé `ffmpeg-<cible>` (ex. `ffmpeg-x86_64-pc-windows-msvc.exe`, `ffmpeg-universal-apple-darwin`) ;
4. macOS : `/opt/homebrew/bin`, `/usr/local/bin` ;
5. le `PATH` (développement : `winget install Gyan.FFmpeg`).

Les binaires ne sont pas versionnés (voir `.gitignore`). `npm run ffmpeg`
les télécharge ici (Windows : build « essentials » de gyan.dev ; macOS :
universel arm64 + x86_64) avec la licence de ffmpeg (GPL), pour une
version autonome : `npm run tauri build -- --config src-tauri/tauri.release.conf.json`.
C'est ce que fait la publication automatique (`.github/workflows/release.yml`).
