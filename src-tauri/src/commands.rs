//! Couche de commandes Tauri : uniquement de l'adaptation (arguments, threads,
//! format binaire). Toute la logique vit dans `io/` et `cpu/`.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};

use crate::cpu::{CpuImage, CpuOpInfo};
use crate::io::decode::{self, DevelopParams};
use crate::io::export::{ImageFormat, VideoExportOptions};
use crate::io::frame::{self, ColorSpace, DType, FrameHeader};
use crate::io::video::{self, VideoInfo};
use crate::state::AppState;

type CmdResult<T> = Result<T, String>;

/// Exécute `f` hors du thread principal avec accès à l'état.
async fn blocking<T: Send + 'static>(
    app: &AppHandle,
    f: impl FnOnce(&AppState) -> CmdResult<T> + Send + 'static,
) -> CmdResult<T> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || f(&app.state::<AppState>()))
        .await
        .map_err(|e| format!("tâche interrompue : {e}"))?
}

/// Corps binaire d'une requête. Si l'IPC de Tauri est retombé sur `postMessage`
/// (après un échec du protocole personnalisé), les octets arrivent en tableau JSON.
fn raw_body(request: &Request<'_>) -> CmdResult<Vec<u8>> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(serde_json::Value::Array(items)) => items
            .iter()
            .map(|v| v.as_u64().filter(|n| *n <= 255).map(|n| n as u8))
            .collect::<Option<Vec<u8>>>()
            .ok_or_else(|| "corps binaire invalide".to_string()),
        InvokeBody::Json(_) => Err("corps binaire attendu".into()),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum MediaProbe {
    Raw,
    Raster,
    Video { info: VideoInfo },
}

#[tauri::command]
pub async fn media_probe(path: PathBuf) -> CmdResult<MediaProbe> {
    if video::is_video(&path) {
        let info = tauri::async_runtime::spawn_blocking(move || video::probe(&path))
            .await
            .map_err(|e| e.to_string())??;
        Ok(MediaProbe::Video { info })
    } else if decode::is_raw(&path) {
        Ok(MediaProbe::Raw)
    } else {
        Ok(MediaProbe::Raster)
    }
}

/// Informations de prise de vue (EXIF) ou de la vidéo.
#[tauri::command]
pub async fn media_info(path: PathBuf) -> CmdResult<crate::io::metadata::MediaInfo> {
    tauri::async_runtime::spawn_blocking(move || crate::io::metadata::media_info(&path))
        .await
        .map_err(|e| e.to_string())?
}

/// Aperçu instantané (JPEG embarqué des RAW). Réponse vide si indisponible.
#[tauri::command]
pub async fn image_preview(app: AppHandle, path: PathBuf, max_size: u32) -> CmdResult<Response> {
    blocking(&app, move |_| Ok(Response::new(decode::embedded_preview(&path, max_size)?.unwrap_or_default()))).await
}

/// Décode + développe. `max_size = None` : pleine résolution (export).
#[tauri::command]
pub async fn image_decode(
    app: AppHandle,
    path: PathBuf,
    develop: DevelopParams,
    max_size: Option<u32>,
) -> CmdResult<Response> {
    blocking(&app, move |st| Ok(Response::new(st.decoded(&path)?.develop(&develop, max_size)))).await
}

#[derive(Serialize)]
pub struct VideoOpened {
    id: u32,
    info: VideoInfo,
}

#[tauri::command]
pub async fn video_open(app: AppHandle, path: PathBuf) -> CmdResult<VideoOpened> {
    blocking(&app, move |st| st.videos.open(&path).map(|(id, info)| VideoOpened { id, info })).await
}

#[tauri::command]
pub async fn video_seek(app: AppHandle, id: u32, frame: u64, max_size: Option<u32>) -> CmdResult<()> {
    blocking(&app, move |st| st.videos.seek(id, frame, max_size)).await
}

#[tauri::command]
pub async fn video_next_frame(app: AppHandle, id: u32, skip_to: Option<u64>) -> CmdResult<Response> {
    blocking(&app, move |st| st.videos.next_frame(id, skip_to).map(Response::new)).await
}

#[tauri::command]
pub async fn video_close(app: AppHandle, id: u32) -> CmdResult<()> {
    blocking(&app, move |st| {
        st.videos.close(id);
        Ok(())
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportImageMeta {
    path: PathBuf,
    format: ImageFormat,
    /// Résolution d'impression (points par pouce), facultative.
    #[serde(default)]
    dpi: Option<f32>,
    /// Crédits de l'auteur, facultatifs.
    #[serde(default)]
    credit: Option<String>,
}

/// Corps : trame sRGB u16 (ou u8), `meta = { path, format }`.
#[tauri::command]
pub async fn export_image(app: AppHandle, request: Request<'_>) -> CmdResult<()> {
    let body = raw_body(&request)?;
    blocking(&app, move |_| {
        let (header, data) = frame::unpack(&body)?;
        let meta: ExportImageMeta = serde_json::from_value(header.meta.clone()).map_err(|e| e.to_string())?;
        crate::io::export::write_image(&meta.path, meta.format, &header, data, meta.dpi, meta.credit.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn export_video_begin(app: AppHandle, options: VideoExportOptions) -> CmdResult<u32> {
    blocking(&app, move |st| st.encoders.begin(options)).await
}

/// Corps : trame sRGB (u8 pour H.264, u16 pour ProRes), `meta = { id }`.
#[tauri::command]
pub async fn export_video_frame(app: AppHandle, request: Request<'_>) -> CmdResult<u64> {
    let body = raw_body(&request)?;
    blocking(&app, move |st| {
        let (header, data) = frame::unpack(&body)?;
        let id = header.meta["id"].as_u64().ok_or("meta.id manquant")? as u32;
        st.encoders.write_frame(id, &header, data)
    })
    .await
}

#[tauri::command]
pub async fn export_video_finish(app: AppHandle, id: u32, cancel: bool) -> CmdResult<u64> {
    blocking(&app, move |st| st.encoders.finish(id, cancel)).await
}

#[tauri::command]
pub fn cpu_list(app: AppHandle) -> Vec<CpuOpInfo> {
    app.state::<AppState>().cpu.list()
}

/// Corps : trame linéaire (f32 ou f16), `meta = { op, args }`. Réponse : trame f16 linéaire.
#[tauri::command]
pub async fn cpu_run(app: AppHandle, request: Request<'_>) -> CmdResult<Response> {
    let body = raw_body(&request)?;
    blocking(&app, move |st| {
        let (header, data) = frame::unpack(&body)?;
        let op = header.meta["op"].as_str().ok_or("meta.op manquant")?.to_string();
        let args = header.meta.get("args").cloned().unwrap_or(serde_json::Value::Null);
        let input = CpuImage { width: header.width, height: header.height, data: frame::bytes_to_f32(header.dtype, data) };
        let out = st.cpu.run(&op, input, &args)?;
        let h = FrameHeader::new(out.width, out.height, DType::F16, ColorSpace::Linear);
        Ok(Response::new(frame::pack(&h, &frame::f32_to_f16_bytes(&out.data))))
    })
    .await
}

/// Après un export : ouvre le fichier avec l'application par défaut, ou
/// montre son dossier avec le fichier sélectionné (`folder = true`).
#[tauri::command]
pub fn reveal_path(path: PathBuf, folder: bool) -> CmdResult<()> {
    if !path.is_file() {
        return Err(format!("fichier introuvable : {}", path.display()));
    }
    #[cfg(target_os = "windows")]
    let spawned = {
        use std::os::windows::process::CommandExt;
        // Guillemets explicites : explorer ne lit pas /select avec la citation standard.
        let arg = if folder { format!("/select,\"{}\"", path.display()) } else { format!("\"{}\"", path.display()) };
        std::process::Command::new("explorer").raw_arg(arg).spawn()
    };
    #[cfg(target_os = "macos")]
    let spawned = {
        let mut cmd = std::process::Command::new("open");
        if folder {
            cmd.arg("-R");
        }
        cmd.arg(&path).spawn()
    };
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let spawned = std::process::Command::new("xdg-open")
        .arg(if folder { path.parent().unwrap_or(&path) } else { &path })
        .spawn();
    spawned.map(|_| ()).map_err(|e| format!("ouverture impossible : {e}"))
}

/// Adresse web acceptée par `open_url` : https, sans espace ni guillemet.
pub fn is_safe_url(url: &str) -> bool {
    url.starts_with("https://") && url.len() < 2048 && !url.chars().any(|c| c.is_whitespace() || c == '"' || c.is_control())
}

/// Ouvre une adresse https dans le navigateur par défaut (À propos → portfolio).
#[tauri::command]
pub fn open_url(url: String) -> CmdResult<()> {
    if !is_safe_url(&url) {
        return Err(format!("adresse refusée : {url}"));
    }
    #[cfg(target_os = "windows")]
    let spawned = {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer").raw_arg(format!("\"{url}\"")).spawn()
    };
    #[cfg(target_os = "macos")]
    let spawned = std::process::Command::new("open").arg(&url).spawn();
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let spawned = std::process::Command::new("xdg-open").arg(&url).spawn();
    spawned.map(|_| ()).map_err(|e| format!("ouverture impossible : {e}"))
}

/// Recopie un message du front dans la sortie du processus (terminal de `tauri dev`).
#[tauri::command]
pub fn log_frontend(app: AppHandle, level: String, message: String) {
    eprintln!("[front:{level}] {message}");
    if let Some(j) = app.try_state::<crate::journal::Journal>() {
        j.write(&level, &message);
    }
}

/// Chemin du journal (Aide → Journal).
#[tauri::command]
pub fn journal_path(app: AppHandle) -> CmdResult<PathBuf> {
    app.try_state::<crate::journal::Journal>().map(|j| j.path().to_path_buf()).ok_or_else(|| "journal indisponible".to_string())
}

#[tauri::command]
pub async fn text_read(path: PathBuf) -> CmdResult<String> {
    std::fs::read_to_string(&path).map_err(|e| format!("lecture {} : {e}", path.display()))
}

#[tauri::command]
pub async fn text_write(path: PathBuf, contents: String) -> CmdResult<()> {
    std::fs::write(&path, contents).map_err(|e| format!("écriture {} : {e}", path.display()))
}

/// Son d'un fichier pour l'aperçu : PCM s16le stéréo 48 kHz.
#[tauri::command]
pub async fn audio_decode(path: PathBuf) -> CmdResult<Response> {
    tauri::async_runtime::spawn_blocking(move || crate::io::sound::decode_pcm(&path).map(Response::new))
        .await
        .map_err(|e| e.to_string())?
}

/// Familles de polices installées (lues une fois, gardées).
#[tauri::command]
pub async fn fonts_list() -> CmdResult<Vec<String>> {
    tauri::async_runtime::spawn_blocking(crate::fonts::families).await.map_err(|e| e.to_string())
}

/// Fichier de réglages de l'app (`<données>/settings/<nom>.json`) ; nom : lettres, chiffres, `-`.
fn settings_file(app: &AppHandle, name: &str) -> CmdResult<PathBuf> {
    if name.is_empty() || name.len() > 40 || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(format!("nom de réglage invalide : {name:?}"));
    }
    Ok(app.path().app_data_dir().map_err(|e| format!("données de l'app : {e}"))?.join("settings").join(format!("{name}.json")))
}

/// Contenu d'un fichier de réglages (None s'il n'existe pas encore).
#[tauri::command]
pub async fn settings_read(app: AppHandle, name: String) -> CmdResult<Option<String>> {
    let path = settings_file(&app, &name)?;
    match std::fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{} : {e}", path.display())),
    }
}

/// Écrit un fichier de réglages (fichier temporaire puis renommage).
#[tauri::command]
pub async fn settings_write(app: AppHandle, name: String, contents: String) -> CmdResult<()> {
    let path = settings_file(&app, &name)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, contents).map_err(|e| format!("{} : {e}", tmp.display()))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("{} : {e}", path.display()))
}

/// Dossier des copies de secours (données de l'app).
fn recovery_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(app.path().app_data_dir().map_err(|e| format!("données de l'app : {e}"))?.join("recovery"))
}

#[tauri::command]
pub async fn recovery_write(app: AppHandle, id: String, contents: String) -> CmdResult<()> {
    crate::recovery::write(&recovery_dir(&app)?, &id, &contents)
}

#[tauri::command]
pub async fn recovery_remove(app: AppHandle, id: String) -> CmdResult<()> {
    crate::recovery::remove(&recovery_dir(&app)?, &id)
}

#[derive(Deserialize)]
pub struct PackageFile {
    src: PathBuf,
    name: String,
}

/// Écrit un paquet .pmp : le projet (chemins relatifs `media/…`) et ses médias.
#[tauri::command]
pub async fn package_write(dest: PathBuf, project: String, files: Vec<PackageFile>) -> CmdResult<()> {
    let files: Vec<(PathBuf, String)> = files.into_iter().map(|f| (f.src, f.name)).collect();
    tauri::async_runtime::spawn_blocking(move || crate::package::write(&dest, &project, &files))
        .await
        .map_err(|e| e.to_string())?
}

/// Décompresse un paquet .pmp à côté de lui ; renvoie le chemin de son project.pmx.
#[tauri::command]
pub async fn package_open(path: PathBuf) -> CmdResult<PathBuf> {
    tauri::async_runtime::spawn_blocking(move || crate::package::unpack(&path)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn files_exist(paths: Vec<PathBuf>) -> CmdResult<Vec<bool>> {
    Ok(crate::package::exist(&paths))
}

/// Cherche des fichiers par leur nom dans des dossiers et leurs sous-dossiers.
#[tauri::command]
pub async fn files_find(roots: Vec<PathBuf>, names: Vec<String>) -> CmdResult<Vec<Option<PathBuf>>> {
    tauri::async_runtime::spawn_blocking(move || crate::package::find_by_name(&roots, &names)).await.map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct RecoveryEntry {
    id: String,
    contents: String,
}

#[tauri::command]
pub async fn recovery_list(app: AppHandle) -> CmdResult<Vec<RecoveryEntry>> {
    Ok(crate::recovery::list(&recovery_dir(&app)?)?.into_iter().map(|(id, contents)| RecoveryEntry { id, contents }).collect())
}

/// Analyse d'une vidéo entière (`kind` : "tracking"). Progression sur `on_progress`,
/// annulable avec `analysis_cancel(job)`. Résultat mis en cache dans le dossier de l'app.
#[tauri::command]
pub async fn analysis_run(
    app: AppHandle,
    kind: String,
    path: PathBuf,
    job: u32,
    on_progress: tauri::ipc::Channel<crate::analysis::Progress>,
) -> CmdResult<crate::analysis::AnalysisResult> {
    let dir = app.path().app_cache_dir().map_err(|e| format!("cache de l'app : {e}"))?.join("analysis");
    blocking(&app, move |st| {
        let flag = st.analyses.start(job);
        let r = crate::analysis::run(&kind, &path, &dir, &flag, |p| {
            let _ = on_progress.send(p);
        });
        st.analyses.end(job);
        r
    })
    .await
}

#[tauri::command]
pub fn analysis_cancel(app: AppHandle, job: u32) {
    app.state::<AppState>().analyses.cancel(job);
}

/// Analyse d'images rendues par le front (calques sous l'effet, photo animée) :
/// résultat en cache pour (`kind`, `key`, fichier `source`), ou nouvelle tâche.
#[tauri::command]
pub async fn analysis_stream_begin(
    app: AppHandle,
    kind: String,
    key: String,
    source: PathBuf,
    fps: f64,
) -> CmdResult<crate::analysis::StreamStart> {
    let dir = app.path().app_cache_dir().map_err(|e| format!("cache de l'app : {e}"))?.join("analysis");
    blocking(&app, move |st| st.analyses.stream_begin(&kind, &key, &source, fps, &dir)).await
}

/// Corps : trame RGBA sRGB u8 (grand côté ≤ 960 px), `meta = { job }`. Renvoie le nombre d'images reçues.
#[tauri::command]
pub async fn analysis_stream_frame(app: AppHandle, request: Request<'_>) -> CmdResult<u32> {
    let body = raw_body(&request)?;
    blocking(&app, move |st| {
        let (header, data) = frame::unpack(&body)?;
        let job = header.meta["job"].as_u64().ok_or("meta.job manquant")? as u32;
        st.analyses.stream_frame(job, &header, data)
    })
    .await
}

#[tauri::command]
pub async fn analysis_stream_finish(app: AppHandle, job: u32) -> CmdResult<crate::analysis::AnalysisResult> {
    blocking(&app, move |st| st.analyses.stream_finish(job)).await
}

#[tauri::command]
pub fn analysis_stream_cancel(app: AppHandle, job: u32) {
    app.state::<AppState>().analyses.stream_cancel(job);
}

#[cfg(test)]
mod tests {
    use super::is_safe_url;

    #[test]
    fn opens_only_plain_https_urls() {
        assert!(is_safe_url("https://paulmarchiset.me"));
        assert!(!is_safe_url("http://paulmarchiset.me"));
        assert!(!is_safe_url("file:///C:/Windows"));
        assert!(!is_safe_url("https://a.b\" & calc"));
        assert!(!is_safe_url("https://a b"));
    }
}
