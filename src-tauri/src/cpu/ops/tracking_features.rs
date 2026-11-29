//! Détection de points saillants pour l'effet `tracking` (Suivi) : coins
//! (Shi–Tomasi) et petites taches claires (différence de gaussiennes).
//!
//! Entrée : grille d'analyse de taille fixe (ne dépend que de l'image pleine
//! résolution, donc identique en aperçu et à l'export), luminance perceptuelle
//! dans le canal R.
//!
//! Sortie : texture commune décrite dans `tracking_encode.rs`.
//!
//! - Sans `slot` : détection seule, points rangés par score décroissant,
//!   identifiant = rang (tests, outils).
//! - Avec `slot` + `frame` (l'effet, source non analysée) : suivi en direct.
//!   Tant que les images arrivent dans l'ordre (lecture, export), les points
//!   sont suivis d'une image à l'autre (`Tracker`, Lucas–Kanade) et gardent
//!   leur identifiant ; la détection ne fait que combler les vides. Après un
//!   saut dans la timeline : nouvelle détection, points affichés d'emblée.

use std::sync::{Mutex, OnceLock};

use super::op_tracking_encode::{encode_points, OutPoint, AGE_MAX};
use super::op_tracking_sequence::{Alive, Tracker, TrackerConfig};
use crate::cpu::{CpuImage, CpuOp, CpuRegistry};

pub fn register(registry: &mut CpuRegistry) {
    registry.register(Features);
}

/// Nombre maximal de points renvoyés (largeur de la sortie).
pub const MAX_POINTS: usize = 256;

struct Features;

impl CpuOp for Features {
    fn id(&self) -> &'static str {
        "tracking.features"
    }

    fn description(&self) -> &'static str {
        "Points saillants (coins + taches claires), suivis en direct avec slot + frame ; args : { maxPoints, imageWidth, imageHeight, seed, slot?, frame? }"
    }

    fn run(&self, img: CpuImage, args: &serde_json::Value) -> Result<CpuImage, String> {
        let max_points = (args["maxPoints"].as_u64().unwrap_or(MAX_POINTS as u64) as usize).clamp(1, 4096);
        let image_w = args["imageWidth"].as_f64().unwrap_or(img.width as f64).max(1.0);
        let image_h = args["imageHeight"].as_f64().unwrap_or(img.height as f64).max(1.0);
        let seed = args["seed"].as_u64().unwrap_or(0) as u32;
        if let (Some(slot), Some(frame)) = (args["slot"].as_str(), args["frame"].as_i64()) {
            let lum: Vec<f32> = img.data.chunks_exact(4).map(|p| p[0].clamp(0.0, 1.0)).collect();
            let out: Vec<OutPoint> = online(slot, frame, lum, img.width as usize, img.height as usize, max_points)
                .iter()
                .map(|a| OutPoint {
                    id: a.id,
                    x: to_image_px(a.x, img.width, image_w),
                    y: to_image_px(a.y, img.height, image_h),
                    strength: a.strength,
                    age: a.age,
                    remaining: a.remaining,
                    shot_age: a.shot_age,
                })
                .collect();
            return Ok(encode_points(&out, max_points, seed));
        }
        let points = detect(&img, max_points);
        let smax = points.first().map(|p| p.score).unwrap_or(1.0).max(1e-12);
        let out: Vec<OutPoint> = points
            .iter()
            .enumerate()
            .map(|(i, p)| OutPoint {
                id: i as u32,
                x: to_image_px(p.x, img.width, image_w),
                y: to_image_px(p.y, img.height, image_h),
                // Racine : étale les scores faibles sur le curseur de seuil.
                strength: (p.score / smax).clamp(0.0, 1.0).sqrt(),
                age: AGE_MAX,
                remaining: AGE_MAX,
                shot_age: AGE_MAX,
            })
            .collect();
        Ok(encode_points(&out, max_points, seed))
    }
}

/// Écart maximal (images) entre deux appels pour continuer le suivi : la
/// lecture de l'aperçu saute des images quand le calcul prend du retard.
const MAX_GAP: i64 = 4;
/// Suivis en direct gardés (un par calque et par mode aperçu / export).
const SESSIONS: usize = 8;

struct Session {
    slot: String,
    last: i64,
    tracker: Tracker,
}

fn sessions() -> &'static Mutex<Vec<Session>> {
    static S: OnceLock<Mutex<Vec<Session>>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(Vec::new()))
}

/// Suivi en direct de `slot` à l'image `frame` : points vivants en px de la
/// grille, rangés par force décroissante. Les points présents depuis le début
/// du suivi (ou du premier plan) ont un âge `AGE_MAX` : pas d'apparition
/// progressive après un saut dans la timeline. Avenir inconnu : `remaining = AGE_MAX`.
fn online(slot: &str, frame: i64, lum: Vec<f32>, w: usize, h: usize, max_points: usize) -> Vec<Alive> {
    if w < 8 || h < 8 || lum.len() != w * h {
        return Vec::new();
    }
    // Calque par calque : la passe CPU d'un calque n'a qu'un calcul en vol.
    let mut all = sessions().lock().unwrap();
    let mut s = match all.iter().position(|s| s.slot == slot) {
        Some(i) => all.remove(i),
        None => Session { slot: slot.to_string(), last: i64::MIN, tracker: Tracker::new(w, h, TrackerConfig::default()) },
    };
    let gap = frame.saturating_sub(s.last);
    let max_tracks = max_points.min(MAX_POINTS);
    if !(1..=MAX_GAP).contains(&gap) || s.tracker.size() != (w, h) || s.tracker.max_tracks() != max_tracks {
        s.tracker = Tracker::new(w, h, TrackerConfig { max_tracks, ..TrackerConfig::default() });
    }
    s.tracker.push(lum);
    s.last = frame;
    let cur = s.tracker.frames() - 1;
    let since = |v: u32| if v >= cur { AGE_MAX } else { v };
    let mut alive: Vec<Alive> = s
        .tracker
        .alive_now()
        .into_iter()
        .map(|a| Alive { age: since(a.age), shot_age: since(a.shot_age), remaining: AGE_MAX, ..a })
        .collect();
    alive.sort_by(|p, q| q.strength.total_cmp(&p.strength).then(p.id.cmp(&q.id)));
    all.push(s);
    if all.len() > SESSIONS {
        all.remove(0);
    }
    alive
}

/// Point détecté, en pixels de la grille d'analyse (sous-pixel), score brut.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Feature {
    pub x: f32,
    pub y: f32,
    pub score: f32,
}

/// Détecte jusqu'à `max_points` points, triés par score décroissant, espacés
/// d'au moins ~1,2 % du grand côté de la grille.
pub fn detect(img: &CpuImage, max_points: usize) -> Vec<Feature> {
    let lum: Vec<f32> = img.data.chunks_exact(4).map(|p| p[0].clamp(0.0, 1.0)).collect();
    detect_luma(&lum, img.width as usize, img.height as usize, max_points)
}

/// Même détection sur une luminance perceptuelle 0..1 (`w × h`).
pub fn detect_luma(lum: &[f32], w: usize, h: usize, max_points: usize) -> Vec<Feature> {
    if w < 8 || h < 8 || lum.len() != w * h {
        return Vec::new();
    }

    // Coins : plus petite valeur propre du tenseur de structure (Shi–Tomasi).
    let (mut ixx, mut iyy, mut ixy) = (vec![0.0f32; w * h], vec![0.0f32; w * h], vec![0.0f32; w * h]);
    let at = |x: isize, y: isize| lum[(y.clamp(0, h as isize - 1) as usize) * w + x.clamp(0, w as isize - 1) as usize];
    for y in 0..h as isize {
        for x in 0..w as isize {
            let gx = (at(x + 1, y - 1) + 2.0 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2.0 * at(x - 1, y) - at(x - 1, y + 1)) / 8.0;
            let gy = (at(x - 1, y + 1) + 2.0 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2.0 * at(x, y - 1) - at(x + 1, y - 1)) / 8.0;
            let i = y as usize * w + x as usize;
            ixx[i] = gx * gx;
            iyy[i] = gy * gy;
            ixy[i] = gx * gy;
        }
    }
    let ixx = gaussian(&ixx, w, h, 1.5);
    let iyy = gaussian(&iyy, w, h, 1.5);
    let ixy = gaussian(&ixy, w, h, 1.5);
    let corner: Vec<f32> = (0..w * h)
        .map(|i| {
            let (a, b, c) = (ixx[i], ixy[i], iyy[i]);
            let half = 0.5 * (a - c);
            (0.5 * (a + c) - (half * half + b * b).sqrt()).max(0.0)
        })
        .collect();

    // Taches claires : différence de gaussiennes, partie positive.
    let g1 = gaussian(&lum, w, h, 1.0);
    let g2 = gaussian(&lum, w, h, 3.0);
    let blob: Vec<f32> = g1.iter().zip(&g2).map(|(a, b)| (a - b).max(0.0)).collect();

    let cmax = corner.iter().cloned().fold(0.0f32, f32::max);
    let bmax = blob.iter().cloned().fold(0.0f32, f32::max);
    // Image (presque) uniforme : rien à suivre.
    const FLOOR_CORNER: f32 = 1e-6;
    const FLOOR_BLOB: f32 = 2e-3;
    let score: Vec<f32> = (0..w * h)
        .map(|i| {
            let c = if cmax > FLOOR_CORNER { corner[i] / cmax } else { 0.0 };
            let b = if bmax > FLOOR_BLOB { blob[i] / bmax } else { 0.0 };
            c.max(0.8 * b)
        })
        .collect();

    // Maxima locaux 5×5, hors bord.
    const BORDER: usize = 3;
    let mut cands: Vec<(usize, usize, f32)> = Vec::new();
    for y in BORDER..h - BORDER {
        'px: for x in BORDER..w - BORDER {
            let s = score[y * w + x];
            if s < 0.01 {
                continue;
            }
            for dy in -2isize..=2 {
                for dx in -2isize..=2 {
                    if dx == 0 && dy == 0 {
                        continue;
                    }
                    let n = score[(y as isize + dy) as usize * w + (x as isize + dx) as usize];
                    // Départage des plateaux : le premier pixel (ordre de lecture) gagne.
                    if n > s || (n == s && (dy < 0 || (dy == 0 && dx < 0))) {
                        continue 'px;
                    }
                }
            }
            cands.push((x, y, s));
        }
    }
    cands.sort_by(|a, b| b.2.total_cmp(&a.2).then(a.1.cmp(&b.1)).then(a.0.cmp(&b.0)));

    // Sélection gloutonne espacée.
    let min_d = (w.max(h) as f32 * 0.012).max(2.0);
    let min_d2 = min_d * min_d;
    let mut out: Vec<Feature> = Vec::new();
    for (x, y, s) in cands {
        if out.len() >= max_points {
            break;
        }
        let (fx, fy) = refine(&score, w, x, y);
        if out.iter().all(|p| (p.x - fx).powi(2) + (p.y - fy).powi(2) >= min_d2) {
            out.push(Feature { x: fx, y: fy, score: s });
        }
    }
    out
}

/// Position sous-pixel du pic par ajustement parabolique (x, y séparés).
fn refine(s: &[f32], w: usize, x: usize, y: usize) -> (f32, f32) {
    let c = s[y * w + x];
    let off = |m: f32, p: f32| {
        let d = m - 2.0 * c + p;
        if d < -1e-12 {
            (0.5 * (m - p) / d).clamp(-0.5, 0.5)
        } else {
            0.0
        }
    };
    let ox = off(s[y * w + x - 1], s[y * w + x + 1]);
    let oy = off(s[(y - 1) * w + x], s[(y + 1) * w + x]);
    (x as f32 + ox, y as f32 + oy)
}

/// Flou gaussien séparable, bords répliqués.
fn gaussian(src: &[f32], w: usize, h: usize, sigma: f32) -> Vec<f32> {
    let r = (sigma * 3.0).ceil() as isize;
    let mut k: Vec<f32> = (-r..=r).map(|i| (-(i * i) as f32 / (2.0 * sigma * sigma)).exp()).collect();
    let sum: f32 = k.iter().sum();
    k.iter_mut().for_each(|v| *v /= sum);
    let mut tmp = vec![0.0f32; w * h];
    for y in 0..h {
        for x in 0..w {
            let mut acc = 0.0;
            for (j, kv) in k.iter().enumerate() {
                let xx = (x as isize + j as isize - r).clamp(0, w as isize - 1) as usize;
                acc += kv * src[y * w + xx];
            }
            tmp[y * w + x] = acc;
        }
    }
    let mut out = vec![0.0f32; w * h];
    for y in 0..h {
        for x in 0..w {
            let mut acc = 0.0;
            for (j, kv) in k.iter().enumerate() {
                let yy = (y as isize + j as isize - r).clamp(0, h as isize - 1) as usize;
                acc += kv * tmp[yy * w + x];
            }
            out[y * w + x] = acc;
        }
    }
    out
}

/// Pixel de la grille d'analyse (centre à +0,5) → pixel entier de l'image pleine résolution.
pub fn to_image_px(v: f32, grid: u32, image: f64) -> u32 {
    let px = ((v as f64 + 0.5) / grid.max(1) as f64 * image).floor();
    px.clamp(0.0, (image - 1.0).max(0.0)) as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn image(w: u32, h: u32, f: impl Fn(u32, u32) -> f32) -> CpuImage {
        let mut img = CpuImage::new(w, h);
        for y in 0..h {
            for x in 0..w {
                let i = ((y * w + x) * 4) as usize;
                let v = f(x, y);
                img.data[i..i + 4].copy_from_slice(&[v, v, v, 0.0]);
            }
        }
        img
    }

    fn decode(out: &CpuImage, i: u32) -> Option<(u32, u32, f32)> {
        let p = out.pixel(i, 0);
        let s = out.pixel(i, 1);
        (s[3] > 0.5).then(|| ((p[0] * 256.0 + p[1]) as u32, (p[2] * 256.0 + p[3]) as u32, s[0]))
    }

    #[test]
    fn grid_to_image_pixels() {
        assert_eq!(to_image_px(0.0, 100, 1000.0), 5);
        assert_eq!(to_image_px(99.0, 100, 1000.0), 995);
        assert_eq!(to_image_px(500.0, 100, 1000.0), 999);
        assert_eq!(to_image_px(-3.0, 100, 1000.0), 0);
    }

    #[test]
    fn flat_image_has_no_points() {
        let reg = CpuRegistry::with_all_ops();
        let out = reg
            .run("tracking.features", image(64, 48, |_, _| 0.4), &serde_json::json!({ "maxPoints": 32, "imageWidth": 640, "imageHeight": 480 }))
            .unwrap();
        assert_eq!((out.width, out.height), (64, 4));
        assert!((0..32).all(|i| decode(&out, i).is_none()));
    }

    #[test]
    fn finds_square_corners_in_image_pixels() {
        // Carré blanc de (20,20) à (44,44) sur une grille 64×64 ; image 640×640.
        let img = image(64, 64, |x, y| if (20..44).contains(&x) && (20..44).contains(&y) { 1.0 } else { 0.0 });
        let reg = CpuRegistry::with_all_ops();
        let out = reg.run("tracking.features", img, &serde_json::json!({ "maxPoints": 16, "imageWidth": 640, "imageHeight": 640 })).unwrap();
        let pts: Vec<_> = (0..16).filter_map(|i| decode(&out, i)).collect();
        for (cx, cy) in [(200, 200), (440, 200), (200, 440), (440, 440)] {
            assert!(
                pts.iter().any(|&(x, y, _)| (x as i32 - cx).abs() <= 25 && (y as i32 - cy).abs() <= 25),
                "coin ({cx},{cy}) absent de {pts:?}"
            );
        }
        // Scores triés, le premier vaut 1.
        assert!((pts[0].2 - 1.0).abs() < 1e-6);
        assert!(pts.windows(2).all(|w| w[0].2 >= w[1].2));
    }

    #[test]
    fn finds_small_bright_spot() {
        let img = image(80, 60, |x, y| {
            let d2 = (x as f32 - 50.0).powi(2) + (y as f32 - 22.0).powi(2);
            0.2 + 0.7 * (-d2 / 2.0).exp()
        });
        let pts = detect(&img, 8);
        assert!(!pts.is_empty());
        assert!(pts.iter().any(|p| (p.x - 50.0).abs() < 1.5 && (p.y - 22.0).abs() < 1.5), "{pts:?}");
    }

    #[test]
    fn respects_count_and_spacing() {
        // Damier : beaucoup de coins candidats.
        let img = image(128, 96, |x, y| if ((x / 6) + (y / 6)) % 2 == 0 { 0.9 } else { 0.1 });
        let pts = detect(&img, 20);
        assert_eq!(pts.len(), 20);
        let min_d = 128.0 * 0.012;
        for (i, a) in pts.iter().enumerate() {
            for b in &pts[i + 1..] {
                assert!(((a.x - b.x).powi(2) + (a.y - b.y).powi(2)).sqrt() >= min_d - 1e-4);
            }
        }
    }

    #[test]
    fn is_deterministic() {
        let img = image(96, 64, |x, y| ((x * 7 + y * 13) % 17) as f32 / 17.0);
        assert_eq!(detect(&img, 64), detect(&img, 64));
    }

    fn moving(k: usize) -> Vec<f32> {
        super::super::op_tracking_klt::tests::texture(200, 150, k as f32 * 1.5, k as f32 * 0.5).d
    }

    #[test]
    fn online_keeps_ids_and_follows_motion() {
        let slot = "test-online-follow";
        let first = online(slot, 0, moving(0), 200, 150, 64);
        assert!(first.len() >= 5);
        assert!(first.iter().all(|a| a.age == AGE_MAX && a.shot_age == AGE_MAX && a.remaining == AGE_MAX));
        let mut last = first.clone();
        for k in 1..6 {
            last = online(slot, k as i64, moving(k), 200, 150, 64);
        }
        // Les points du début sont toujours là, ont suivi le décalage (7,5 ; 2,5) et restent « anciens ».
        let mut kept = 0;
        for a in &first {
            if let Some(b) = last.iter().find(|b| b.id == a.id) {
                kept += 1;
                assert!((b.x - a.x - 7.5).abs() < 0.5 && (b.y - a.y - 2.5).abs() < 0.5, "{a:?} → {b:?}");
                assert_eq!(b.age, AGE_MAX);
            }
        }
        assert!(kept * 2 >= first.len(), "{kept} / {}", first.len());
        // Les points ajoutés en route ont un âge réel (apparition progressive).
        assert!(last.iter().all(|b| b.age == AGE_MAX || b.age < 6));
        assert!(last.windows(2).all(|w| w[0].strength >= w[1].strength));
    }

    #[test]
    fn online_restarts_after_a_jump() {
        let slot = "test-online-jump";
        let a = online(slot, 10, moving(0), 200, 150, 64);
        online(slot, 11, moving(1), 200, 150, 64);
        // Saut en arrière : nouvelle détection, mêmes points que la première fois.
        let b = online(slot, 3, moving(0), 200, 150, 64);
        assert_eq!(a.iter().map(|p| (p.id, p.x, p.y)).collect::<Vec<_>>(), b.iter().map(|p| (p.id, p.x, p.y)).collect::<Vec<_>>());
        // Autre emplacement : indépendant.
        let c = online("test-online-other", 4, moving(0), 200, 150, 64);
        assert_eq!(c.len(), a.len());
    }

    #[test]
    fn op_uses_online_mode_with_slot_and_frame() {
        let reg = CpuRegistry::with_all_ops();
        let mut img = CpuImage::new(200, 150);
        for (i, v) in moving(0).iter().enumerate() {
            img.data[i * 4] = *v;
        }
        let args = serde_json::json!({ "maxPoints": 256, "imageWidth": 2000, "imageHeight": 1500, "seed": 1, "slot": "test-online-op", "frame": 0 });
        let out = reg.run("tracking.features", img, &args).unwrap();
        assert_eq!((out.width, out.height), (256, 4));
        let p = decode(&out, 0).unwrap();
        assert!(p.0 < 2000 && p.1 < 1500);
        assert_eq!(out.pixel(0, 2)[0], AGE_MAX as f32);
    }
}
