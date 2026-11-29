//! Import vidéo via ffmpeg : sondage (ffprobe) et sessions de décodage qui
//! diffusent des trames RGBA8 sRGB au front, à la demande (modèle « pull »).

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;

use super::ffmpeg;
use super::frame::{self, ColorSpace, DType, FrameHeader};

const VIDEO_EXTENSIONS: &[&str] = &["mp4", "mov", "m4v", "mkv", "avi", "webm", "mxf", "mts", "m2ts", "gif"];

pub fn is_video(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| VIDEO_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoInfo {
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub duration: f64,
    pub frame_count: u64,
    pub has_audio: bool,
    pub codec: String,
    /// Matrice YUV→RGB de la source : "bt709", "bt601" ou "bt2020".
    pub matrix: String,
}

/// Matrice YUV de la piste (`color_space` de ffprobe), sinon d'après la taille.
fn yuv_matrix(color_space: Option<&str>, height: u32) -> &'static str {
    match color_space.unwrap_or("") {
        "bt709" => "bt709",
        "smpte170m" | "bt470bg" | "fcc" => "bt601",
        "bt2020nc" | "bt2020c" => "bt2020",
        _ if height >= 720 => "bt709",
        _ => "bt601",
    }
}

pub fn probe(path: &Path) -> Result<VideoInfo, String> {
    let out = ffmpeg::ffprobe()
        .args(["-v", "error", "-print_format", "json", "-show_streams", "-show_format"])
        .arg(path)
        .output()
        .map_err(ffmpeg::not_found_hint)?;
    if !out.status.success() {
        return Err(format!("ffprobe : {}", String::from_utf8_lossy(&out.stderr)));
    }
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    let streams = v["streams"].as_array().cloned().unwrap_or_default();
    let video = streams
        .iter()
        .find(|s| s["codec_type"] == "video")
        .ok_or("aucune piste vidéo")?;
    let has_audio = streams.iter().any(|s| s["codec_type"] == "audio");

    let parse_rate = |s: &str| -> Option<f64> {
        let mut it = s.split('/');
        let n: f64 = it.next()?.parse().ok()?;
        let d: f64 = it.next().unwrap_or("1").parse().ok()?;
        (d > 0.0 && n > 0.0).then(|| n / d)
    };
    let fps = video["avg_frame_rate"]
        .as_str()
        .and_then(parse_rate)
        .or_else(|| video["r_frame_rate"].as_str().and_then(parse_rate))
        .unwrap_or(30.0);
    let duration = video["duration"]
        .as_str()
        .or_else(|| v["format"]["duration"].as_str())
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0);

    let mut width = video["width"].as_u64().unwrap_or(0) as u32;
    let mut height = video["height"].as_u64().unwrap_or(0) as u32;
    // ffmpeg applique la rotation des métadonnées (iPhone) au décodage.
    let rotation = video["side_data_list"]
        .as_array()
        .and_then(|l| l.iter().find_map(|s| s["rotation"].as_f64()))
        .or_else(|| video["tags"]["rotate"].as_str().and_then(|s| s.parse().ok()))
        .unwrap_or(0.0);
    if (rotation.abs() - 90.0).abs() < 1.0 || (rotation.abs() - 270.0).abs() < 1.0 {
        std::mem::swap(&mut width, &mut height);
    }

    let matrix = yuv_matrix(video["color_space"].as_str(), video["height"].as_u64().unwrap_or(0) as u32).to_string();
    Ok(VideoInfo {
        matrix,
        width,
        height,
        fps,
        duration,
        frame_count: (duration * fps).round() as u64,
        has_audio,
        codec: video["codec_name"].as_str().unwrap_or("?").to_string(),
    })
}

/// Au-delà, le front repositionne plutôt que de faire jeter autant de trames.
const MAX_SKIP: u64 = 600;

struct Decoder {
    child: Child,
    rx: Arc<Mutex<Receiver<Vec<u8>>>>,
    generation: u32,
    width: u32,
    height: u32,
    start_frame: u64,
    read: u64,
}

impl Drop for Decoder {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

struct Session {
    path: PathBuf,
    info: VideoInfo,
    decoder: Option<Decoder>,
}

#[derive(Default)]
pub struct VideoSessions {
    next: AtomicU32,
    sessions: Mutex<HashMap<u32, Session>>,
}

/// Taille de sortie : tient dans `max` en gardant le ratio, dimensions paires.
fn fit(w: u32, h: u32, max: Option<u32>) -> (u32, u32) {
    let long = w.max(h).max(1);
    let s = match max {
        Some(m) if m < long => m as f64 / long as f64,
        _ => 1.0,
    };
    let even = |v: f64| ((v.round() as u32).max(2) / 2) * 2;
    (even(w as f64 * s), even(h as f64 * s))
}

impl VideoSessions {
    pub fn open(&self, path: &Path) -> Result<(u32, VideoInfo), String> {
        let info = probe(path)?;
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        self.sessions
            .lock()
            .unwrap()
            .insert(id, Session { path: path.to_path_buf(), info: info.clone(), decoder: None });
        Ok((id, info))
    }

    /// (Re)démarre le décodage à la trame `frame`, à `max_size` (côté long) au plus.
    pub fn seek(&self, id: u32, frame_index: u64, max_size: Option<u32>) -> Result<(), String> {
        let mut sessions = self.sessions.lock().unwrap();
        let s = sessions.get_mut(&id).ok_or("session vidéo inconnue")?;
        s.decoder = None;
        let (w, h) = fit(s.info.width, s.info.height, max_size);
        let t = frame_index as f64 / s.info.fps;
        let mut child = ffmpeg::ffmpeg()
            .args(["-v", "error", "-nostdin", "-ss", &format!("{t:.6}"), "-i"])
            .arg(&s.path)
            .args([
                "-an",
                "-sn",
                "-vf",
                // 4:2:0 natif (2,7× moins d'octets que RGBA) ; conversion RGB sur le GPU.
                &format!(
                    "fps={},scale={w}:{h}:flags=bicubic:out_range=tv:out_color_matrix={},format=yuv420p",
                    s.info.fps, s.info.matrix
                ),
                "-f",
                "rawvideo",
                "-pix_fmt",
                "yuv420p",
                "-",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(ffmpeg::not_found_hint)?;
        let mut stdout = child.stdout.take().unwrap();
        let size = FrameHeader::yuv420p(w, h).data_len();
        let (tx, rx) = sync_channel::<Vec<u8>>(6);
        std::thread::spawn(move || loop {
            let mut buf = vec![0u8; size];
            if stdout.read_exact(&mut buf).is_err() || tx.send(buf).is_err() {
                break;
            }
        });
        let generation = self.next.fetch_add(1, Ordering::Relaxed);
        s.decoder = Some(Decoder {
            child,
            rx: Arc::new(Mutex::new(rx)),
            generation,
            width: w,
            height: h,
            start_frame: frame_index,
            read: 0,
        });
        Ok(())
    }

    /// Trame suivante du décodeur courant (YUV 4:2:0 u8). `meta.eof = true` en fin de fichier.
    /// `skip_to` : les trames d'index inférieur sont jetées ici, sans transfert
    /// au front (lecture en temps réel quand l'affichage prend du retard).
    pub fn next_frame(&self, id: u32, skip_to: Option<u64>) -> Result<Vec<u8>, String> {
        // On ne garde pas le verrou des sessions pendant l'attente de ffmpeg.
        let (rx, generation, w, h, mut index, matrix) = {
            let mut sessions = self.sessions.lock().unwrap();
            let s = sessions.get_mut(&id).ok_or("session vidéo inconnue")?;
            let matrix = s.info.matrix.clone();
            let d = s.decoder.as_mut().ok_or("décodeur non démarré (appeler video_seek)")?;
            (d.rx.clone(), d.generation, d.width, d.height, d.start_frame + d.read, matrix)
        };
        let mut result;
        loop {
            result = rx.lock().unwrap().recv_timeout(Duration::from_secs(10));
            match (&result, skip_to) {
                (Ok(_), Some(target)) if index < target && target - index <= MAX_SKIP => index += 1,
                _ => break,
            }
        }
        {
            let mut sessions = self.sessions.lock().unwrap();
            match sessions.get_mut(&id).and_then(|s| s.decoder.as_mut()) {
                Some(d) if d.generation == generation => {
                    d.read = index - d.start_frame + u64::from(result.is_ok());
                }
                _ => return Err("décodage interrompu par un déplacement".into()),
            }
        }
        match result {
            Ok(buf) => {
                let header = FrameHeader::yuv420p(w, h)
                    .with_meta(serde_json::json!({ "index": index, "eof": false, "matrix": matrix }));
                Ok(frame::pack(&header, &buf))
            }
            Err(RecvTimeoutError::Disconnected) => {
                let header = FrameHeader { width: 0, height: 0, ..FrameHeader::new(0, 0, DType::U8, ColorSpace::Srgb) }
                    .with_meta(serde_json::json!({ "index": index, "eof": true }));
                Ok(frame::pack(&header, &[]))
            }
            Err(RecvTimeoutError::Timeout) => Err("délai dépassé en attendant ffmpeg".into()),
        }
    }

    pub fn close(&self, id: u32) {
        self.sessions.lock().unwrap().remove(&id);
    }
}
