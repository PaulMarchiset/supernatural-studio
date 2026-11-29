//! Lecture au rendu d'une analyse vidéo de l'effet `tracking` (Suivi) : les
//! points vivants à l'image courante, au format de `tracking_encode.rs`.
//! L'image d'entrée est ignorée (minuscule, seulement là pour le contrat).
//!
//! args : `{ file, time, fps, imageWidth, imageHeight, maxPoints, seed }`.

use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};

use super::op_tracking_encode::{encode_points, OutPoint};
use super::op_tracking_features::{to_image_px, MAX_POINTS};
use super::op_tracking_sequence::Analysis;
use crate::cpu::{CpuImage, CpuOp, CpuRegistry};

pub fn register(registry: &mut CpuRegistry) {
    registry.register(Tracks);
}

/// Analyses gardées en mémoire (les plus récentes en dernier).
const CACHED: usize = 2;

fn cache() -> &'static Mutex<Vec<(String, Arc<Analysis>)>> {
    static C: OnceLock<Mutex<Vec<(String, Arc<Analysis>)>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(Vec::new()))
}

/// Analyse lue depuis son fichier (mise en cache par chemin + date de modification).
pub fn load(path: &str) -> Result<Arc<Analysis>, String> {
    let modified = std::fs::metadata(Path::new(path))
        .and_then(|m| m.modified())
        .map_err(|_| "analyse de suivi introuvable : relancer « Analyser »".to_string())?;
    let key = format!("{path}|{modified:?}");
    let mut c = cache().lock().unwrap();
    if let Some(i) = c.iter().position(|(k, _)| *k == key) {
        let hit = c.remove(i);
        let a = hit.1.clone();
        c.push(hit);
        return Ok(a);
    }
    let bytes = std::fs::read(path).map_err(|e| format!("analyse de suivi illisible : {e}"))?;
    let a = Arc::new(Analysis::from_bytes(&bytes)?);
    c.push((key, a.clone()));
    if c.len() > CACHED {
        c.remove(0);
    }
    Ok(a)
}

/// Image de la vidéo affichée au temps `time` (même arrondi que le lecteur).
pub fn frame_at(time: f64, fps: f64, frame_count: u32) -> u32 {
    let f = (time.max(0.0) * fps.max(1e-6)).round();
    (f as u32).min(frame_count.saturating_sub(1))
}

/// Points vivants à `frame`, en px de l'image pleine résolution, rangés par
/// force de détection décroissante (stable d'une image à l'autre).
pub fn points_at(a: &Analysis, frame: u32, image_w: f64, image_h: f64) -> Vec<OutPoint> {
    let mut alive = a.alive_at(frame);
    alive.sort_by(|p, q| q.strength.total_cmp(&p.strength).then(p.id.cmp(&q.id)));
    alive
        .iter()
        .map(|p| OutPoint {
            id: p.id,
            x: to_image_px(p.x, a.width, image_w),
            y: to_image_px(p.y, a.height, image_h),
            strength: p.strength,
            age: p.age,
            remaining: p.remaining,
            shot_age: p.shot_age,
        })
        .collect()
}

struct Tracks;

impl CpuOp for Tracks {
    fn id(&self) -> &'static str {
        "tracking.tracks"
    }

    fn description(&self) -> &'static str {
        "Points suivis d'une analyse vidéo à l'image courante ; args : { file, time, fps, imageWidth, imageHeight, maxPoints, seed }"
    }

    fn run(&self, _img: CpuImage, args: &serde_json::Value) -> Result<CpuImage, String> {
        let file = args["file"].as_str().ok_or("analyse de suivi : fichier manquant")?;
        let a = load(file)?;
        let fps = args["fps"].as_f64().unwrap_or(30.0);
        let frame = frame_at(args["time"].as_f64().unwrap_or(0.0), fps, a.frame_count);
        let max_points = (args["maxPoints"].as_u64().unwrap_or(MAX_POINTS as u64) as usize).clamp(1, 4096);
        let image_w = args["imageWidth"].as_f64().unwrap_or(a.width as f64).max(1.0);
        let image_h = args["imageHeight"].as_f64().unwrap_or(a.height as f64).max(1.0);
        let seed = args["seed"].as_u64().unwrap_or(0) as u32;
        Ok(encode_points(&points_at(&a, frame, image_w, image_h), max_points, seed))
    }
}

#[cfg(test)]
mod tests {
    use super::super::op_tracking_sequence::Track;
    use super::*;

    fn sample() -> Analysis {
        Analysis {
            width: 100,
            height: 50,
            frame_count: 10,
            cuts: vec![0, 6],
            tracks: vec![
                Track { id: 1, shot: 0, start: 0, strength: 0.4, pts: vec![[10.0, 10.0], [11.0, 10.0], [12.0, 10.0]] },
                Track { id: 2, shot: 0, start: 1, strength: 0.9, pts: vec![[50.0, 20.0], [50.0, 21.0]] },
                Track { id: 3, shot: 1, start: 6, strength: 0.7, pts: vec![[30.0, 30.0]; 4] },
            ],
        }
    }

    #[test]
    fn frame_mapping_matches_the_player() {
        assert_eq!(frame_at(0.0, 30.0, 10), 0);
        assert_eq!(frame_at(0.1, 30.0, 10), 3);
        assert_eq!(frame_at(99.0, 30.0, 10), 9);
        assert_eq!(frame_at(-1.0, 30.0, 10), 0);
    }

    #[test]
    fn points_are_scaled_and_ordered_by_strength() {
        let pts = points_at(&sample(), 1, 1000.0, 500.0);
        assert_eq!(pts.iter().map(|p| p.id).collect::<Vec<_>>(), vec![2, 1]);
        assert_eq!((pts[0].x, pts[0].y), (505, 205));
        assert_eq!((pts[1].x, pts[1].y, pts[1].age, pts[1].remaining), (115, 105, 1, 1));
        let later = points_at(&sample(), 7, 1000.0, 500.0);
        assert_eq!((later.len(), later[0].id, later[0].shot_age), (1, 3, 1));
    }

    #[test]
    fn runs_from_a_file_through_the_registry() {
        let path = std::env::temp_dir().join(format!("cfx-tracks-test-{}.cfxt", std::process::id()));
        std::fs::write(&path, sample().to_bytes()).unwrap();
        let reg = CpuRegistry::with_all_ops();
        let args = serde_json::json!({ "file": path.to_string_lossy(), "time": 1.0 / 30.0, "fps": 30.0, "imageWidth": 1000, "imageHeight": 500, "maxPoints": 256, "seed": 1 });
        let out = reg.run("tracking.tracks", CpuImage::new(8, 8), &args).unwrap();
        assert_eq!((out.width, out.height), (256, 4));
        assert_eq!(out.pixel(0, 1)[1], 2.0);
        assert_eq!(out.pixel(1, 1)[1], 1.0);
        assert_eq!(out.pixel(2, 1)[3], 0.0);
        std::fs::remove_file(&path).ok();
        let missing = reg.run("tracking.tracks", CpuImage::new(8, 8), &args);
        assert!(missing.is_err());
    }
}
