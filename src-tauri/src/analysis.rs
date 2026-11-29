//! Analyses d'une vidéo entière, lancées depuis le panneau d'un calque (bouton
//! « Analyser » d'un effet qui déclare `analysis` dans son contrat).
//!
//! `tracking` : points suivis image par image (effet Suivi), voir
//! `cpu/ops/tracking_sequence.rs`. La vidéo est décodée par ffmpeg en niveaux
//! de gris (≤ 960 px de grand côté), le résultat écrit dans le cache de l'app
//! et réutilisé tant que le fichier vidéo ne change pas.
//!
//! Image rendue (`Stream`) : quand des calques sont sous l'effet, ou sur une
//! photo, le front rend chaque image de la timeline jusqu'au calque exclu et
//! l'envoie ici, dans l'ordre (`stream_begin` / `stream_frame` /
//! `stream_finish`). Même suivi, même cache, clé fournie par le front (contenu
//! des calques en dessous) plus la date du fichier source.

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;

use crate::cpu::generated::op_tracking_sequence::{Analysis, Tracker, TrackerConfig};
use crate::io::frame::{self, ColorSpace, DType, FrameHeader, Layout};
use crate::io::{ffmpeg, video};

/// Changer quand l'algorithme change : les anciens résultats en cache sont ignorés.
const TRACKING_VERSION: u32 = 1;
/// Grand côté de la grille d'analyse (px).
const TRACKING_LONG_SIDE: f64 = 960.0;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisResult {
    pub kind: String,
    /// Fichier du résultat, lu au rendu par l'opération CPU de l'effet.
    pub file: String,
    /// Vidéo analysée.
    pub source: String,
    pub frames: u32,
    pub fps: f64,
    pub width: u32,
    pub height: u32,
    pub shots: u32,
    pub points: u32,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Progress {
    pub done: u32,
    pub total: u32,
}

/// Analyse d'images rendues par le front, en cours.
pub struct Stream {
    kind: String,
    file: PathBuf,
    source: String,
    fps: f64,
    tracker: Option<Tracker>,
}

/// Début d'une analyse d'images rendues : résultat déjà en cache, ou tâche ouverte.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamStart {
    pub job: Option<u32>,
    pub cached: Option<AnalysisResult>,
}

/// Analyses en cours (drapeaux d'annulation par numéro de tâche, flux).
#[derive(Default)]
pub struct Analyses {
    jobs: Mutex<HashMap<u32, Arc<AtomicBool>>>,
    streams: Mutex<HashMap<u32, Stream>>,
    next_stream: AtomicU32,
}

impl Analyses {
    pub fn start(&self, job: u32) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        self.jobs.lock().unwrap().insert(job, flag.clone());
        flag
    }
    pub fn end(&self, job: u32) {
        self.jobs.lock().unwrap().remove(&job);
    }
    pub fn cancel(&self, job: u32) {
        if let Some(f) = self.jobs.lock().unwrap().get(&job) {
            f.store(true, Ordering::Relaxed);
        }
    }
}

/// FNV-1a 64 bits : nom de fichier de cache stable d'une version à l'autre.
fn fnv(parts: &[&[u8]]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for p in parts {
        for &b in p.iter().chain(&[0xFFu8]) {
            h ^= b as u64;
            h = h.wrapping_mul(0x0100_0000_01b3);
        }
    }
    h
}

fn cache_file(kind: &str, version: u32, path: &Path, dir: &Path) -> Result<PathBuf, String> {
    cache_file_for(kind, version, path, b"", dir)
}

/// Nom du cache : type, version, fichier source (chemin, taille, date) et `extra`
/// (clé de l'image rendue ; vide pour la vidéo seule).
fn cache_file_for(kind: &str, version: u32, path: &Path, extra: &[u8], dir: &Path) -> Result<PathBuf, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("source introuvable : {e}"))?;
    let mtime = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis()).unwrap_or(0);
    let (version, len, mtime) = (version.to_le_bytes(), meta.len().to_le_bytes(), mtime.to_le_bytes());
    let source = path.to_string_lossy();
    let mut parts: Vec<&[u8]> = vec![kind.as_bytes(), &version, source.as_bytes(), &len, &mtime];
    // Vidéo seule : même nom qu'avant l'analyse d'images rendues.
    if !extra.is_empty() {
        parts.push(extra);
    }
    let key = fnv(&parts);
    Ok(dir.join(format!("{kind}-{key:016x}.cfxt")))
}

/// Taille de la grille d'analyse : grand côté ≤ 960, côtés pairs.
pub fn grid_size(width: u32, height: u32) -> (usize, usize) {
    let k = (TRACKING_LONG_SIDE / width.max(height).max(1) as f64).min(1.0);
    let even = |v: f64| ((v.round() as usize) & !1).max(16);
    (even(width as f64 * k), even(height as f64 * k))
}

fn result(kind: &str, file: &Path, source: &Path, fps: f64, a: &Analysis) -> AnalysisResult {
    AnalysisResult {
        kind: kind.into(),
        file: file.to_string_lossy().into_owned(),
        source: source.to_string_lossy().into_owned(),
        frames: a.frame_count,
        fps,
        width: a.width,
        height: a.height,
        shots: a.cuts.len() as u32,
        points: a.tracks.len() as u32,
    }
}

pub fn run(kind: &str, path: &Path, cache_dir: &Path, cancel: &AtomicBool, progress: impl Fn(Progress)) -> Result<AnalysisResult, String> {
    if kind != "tracking" {
        return Err(format!("analyse inconnue : {kind}"));
    }
    if !video::is_video(path) {
        return Err("l'analyse demande une vidéo comme source".into());
    }
    let info = video::probe(path)?;
    let file = cache_file(kind, TRACKING_VERSION, path, cache_dir)?;
    if let Ok(bytes) = std::fs::read(&file) {
        if let Ok(a) = Analysis::from_bytes(&bytes) {
            return Ok(result(kind, &file, path, info.fps, &a));
        }
    }

    let (w, h) = grid_size(info.width, info.height);
    let total = info.frame_count.min(u32::MAX as u64) as u32;
    let mut child = ffmpeg::ffmpeg()
        .args(["-v", "error", "-nostdin", "-i"])
        .arg(path)
        .args(["-an", "-vf", &format!("scale={w}:{h}:flags=area"), "-pix_fmt", "gray", "-f", "rawvideo", "-"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(ffmpeg::not_found_hint)?;
    let mut stdout = child.stdout.take().ok_or("ffmpeg : sortie indisponible")?;
    let mut buf = vec![0u8; w * h];
    let mut tracker = Tracker::new(w, h, TrackerConfig::default());
    let mut done = 0u32;
    progress(Progress { done, total });
    while stdout.read_exact(&mut buf).is_ok() {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("analyse annulée".into());
        }
        tracker.push(buf.iter().map(|&v| v as f32 / 255.0).collect());
        done += 1;
        if done % 3 == 0 {
            progress(Progress { done, total: total.max(done) });
        }
    }
    let _ = child.wait();
    if done == 0 {
        return Err("ffmpeg n'a renvoyé aucune image".into());
    }
    let a = tracker.finish();
    write_cache(&file, &a)?;
    progress(Progress { done, total: done });
    Ok(result(kind, &file, path, info.fps, &a))
}

/// Luminance perceptuelle (Y' BT.709 sur les valeurs sRGB, comme ffmpeg en gris) d'une trame RGBA sRGB.
fn luma(header: &FrameHeader, data: &[u8]) -> Result<Vec<f32>, String> {
    if header.layout != Layout::Rgba || header.color_space != ColorSpace::Srgb || !matches!(header.dtype, DType::U8 | DType::U16) {
        return Err("analyse : trame RGBA sRGB 8 ou 16 bits attendue".into());
    }
    let px = frame::bytes_to_f32(header.dtype, data);
    if px.len() != (header.width * header.height * 4) as usize {
        return Err("analyse : taille de trame incohérente".into());
    }
    Ok(px.chunks_exact(4).map(|p| (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]).clamp(0.0, 1.0)).collect())
}

impl Analyses {
    /// Ouvre une analyse d'images rendues, sauf si son résultat est déjà en cache.
    pub fn stream_begin(&self, kind: &str, key: &str, source: &Path, fps: f64, cache_dir: &Path) -> Result<StreamStart, String> {
        if kind != "tracking" {
            return Err(format!("analyse inconnue : {kind}"));
        }
        if key.is_empty() || !(fps > 0.0) {
            return Err("analyse : clé ou cadence manquante".into());
        }
        let file = cache_file_for(kind, TRACKING_VERSION, source, format!("render|{key}").as_bytes(), cache_dir)?;
        if let Ok(bytes) = std::fs::read(&file) {
            if let Ok(a) = Analysis::from_bytes(&bytes) {
                return Ok(StreamStart { job: None, cached: Some(result(kind, &file, source, fps, &a)) });
            }
        }
        let job = self.next_stream.fetch_add(1, Ordering::Relaxed) + 1;
        let stream = Stream { kind: kind.into(), file, source: source.to_string_lossy().into_owned(), fps, tracker: None };
        self.streams.lock().unwrap().insert(job, stream);
        Ok(StreamStart { job: Some(job), cached: None })
    }

    /// Ajoute l'image suivante (RGBA sRGB, grand côté ≤ 960 px) ; renvoie le nombre d'images reçues.
    pub fn stream_frame(&self, job: u32, header: &FrameHeader, data: &[u8]) -> Result<u32, String> {
        let lum = luma(header, data)?;
        let (w, h) = (header.width as usize, header.height as usize);
        // Le suivi d'une image prend du temps : hors du verrou.
        let mut s = self.streams.lock().unwrap().remove(&job).ok_or("analyse annulée")?;
        let tracker = s.tracker.get_or_insert_with(|| Tracker::new(w, h, TrackerConfig::default()));
        if tracker.size() != (w, h) {
            return Err("analyse : la taille des images a changé".into());
        }
        tracker.push(lum);
        let n = tracker.frames();
        self.streams.lock().unwrap().insert(job, s);
        Ok(n)
    }

    /// Termine l'analyse : écrit le cache et renvoie le résultat.
    pub fn stream_finish(&self, job: u32) -> Result<AnalysisResult, String> {
        let s = self.streams.lock().unwrap().remove(&job).ok_or("analyse annulée")?;
        let a = s.tracker.ok_or("aucune image analysée")?.finish();
        write_cache(&s.file, &a)?;
        Ok(result(&s.kind, &s.file, Path::new(&s.source), s.fps, &a))
    }

    pub fn stream_cancel(&self, job: u32) {
        self.streams.lock().unwrap().remove(&job);
    }
}

fn write_cache(file: &Path, a: &Analysis) -> Result<(), String> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("cache d'analyse : {e}"))?;
    }
    let tmp = file.with_extension("tmp");
    std::fs::write(&tmp, a.to_bytes()).map_err(|e| format!("cache d'analyse : {e}"))?;
    std::fs::rename(&tmp, file).map_err(|e| format!("cache d'analyse : {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grid_is_even_and_bounded() {
        assert_eq!(grid_size(3840, 2160), (960, 540));
        assert_eq!(grid_size(720, 1280), (540, 960));
        assert_eq!(grid_size(640, 360), (640, 360));
        assert_eq!(grid_size(1, 1), (16, 16));
    }

    #[test]
    fn cache_name_changes_with_version_and_file() {
        let dir = std::env::temp_dir();
        let f = dir.join(format!("cfx-analysis-test-{}.bin", std::process::id()));
        std::fs::write(&f, b"abc").unwrap();
        let a = cache_file("tracking", 1, &f, &dir).unwrap();
        assert_eq!(a, cache_file("tracking", 1, &f, &dir).unwrap());
        assert_ne!(a, cache_file("tracking", 2, &f, &dir).unwrap());
        std::fs::write(&f, b"abcd").unwrap();
        assert_ne!(a, cache_file("tracking", 1, &f, &dir).unwrap());
        std::fs::remove_file(&f).ok();
    }

    #[test]
    fn rejects_unknown_kind_and_non_video() {
        let flag = AtomicBool::new(false);
        let dir = std::env::temp_dir();
        assert!(run("nope", Path::new("a.mp4"), &dir, &flag, |_| {}).is_err());
        assert!(run("tracking", Path::new("a.png"), &dir, &flag, |_| {}).is_err());
    }

    #[test]
    fn stream_tracks_rendered_frames_and_caches_the_result() {
        use crate::cpu::generated::op_tracking_klt::tests::texture;
        let dir = std::env::temp_dir().join(format!("cfx-stream-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("photo.png");
        std::fs::write(&src, b"img").unwrap();
        let an = Analyses::default();
        let start = an.stream_begin("tracking", "k1", &src, 25.0, &dir).unwrap();
        assert!(start.cached.is_none());
        let job = start.job.unwrap();
        let (w, h) = (200u32, 150u32);
        for k in 0..6 {
            let g = texture(w as usize, h as usize, k as f32, 0.0);
            let rgba: Vec<u8> = g.d.iter().flat_map(|v| {
                let b = (v.clamp(0.0, 1.0) * 255.0).round() as u8;
                [b, b, b, 255]
            }).collect();
            let header = FrameHeader::new(w, h, DType::U8, ColorSpace::Srgb);
            assert_eq!(an.stream_frame(job, &header, &rgba).unwrap(), k + 1);
        }
        let bad = FrameHeader::new(10, 10, DType::U8, ColorSpace::Srgb);
        assert!(an.stream_frame(job, &bad, &[0; 400]).is_err(), "taille changée");
        // La tâche a été close par l'erreur.
        assert!(an.stream_finish(job).is_err());

        let job = an.stream_begin("tracking", "k1", &src, 25.0, &dir).unwrap().job.unwrap();
        for k in 0..6 {
            let g = texture(w as usize, h as usize, k as f32, 0.0);
            let rgba: Vec<u8> = g.d.iter().flat_map(|v| { let b = (v.clamp(0.0, 1.0) * 255.0).round() as u8; [b, b, b, 255] }).collect();
            an.stream_frame(job, &FrameHeader::new(w, h, DType::U8, ColorSpace::Srgb), &rgba).unwrap();
        }
        let r = an.stream_finish(job).unwrap();
        assert_eq!((r.frames, r.width, r.height, r.fps, r.shots), (6, 200, 150, 25.0, 1));
        assert!(r.points > 0);
        // Même clé : en cache ; autre clé : nouvelle analyse.
        let again = an.stream_begin("tracking", "k1", &src, 25.0, &dir).unwrap();
        assert_eq!(again.cached.unwrap().file, r.file);
        assert!(an.stream_begin("tracking", "k2", &src, 25.0, &dir).unwrap().job.is_some());
        let f = FrameHeader::new(1, 1, DType::F32, ColorSpace::Linear);
        assert!(luma(&f, &[0; 16]).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }
}
