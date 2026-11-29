//! Analyse d'une vidéo entière pour l'effet `tracking` (Suivi) : coupures de
//! plan, points suivis d'image en image (KLT) avec un identifiant stable,
//! naissances (détection des coins / taches claires) et morts (point perdu,
//! sorti du cadre, coupure). Le résultat (`Analysis`) se sérialise en binaire
//! compact et se relit image par image au rendu.
//!
//! Positions en px de la grille d'analyse (centre du pixel (0,0) en (0,0)).

use super::op_tracking_features::detect_luma;
use super::op_tracking_klt::{pyramid, track_points, Gray, KltParams};
use crate::cpu::CpuRegistry;

/// Pas d'opération CPU ici (voir `tracking.tracks` pour la lecture au rendu).
pub fn register(_registry: &mut CpuRegistry) {}

#[derive(Debug, Clone, Copy)]
pub struct TrackerConfig {
    /// Points suivis au plus en même temps.
    pub max_tracks: usize,
    /// Recherche de nouveaux points toutes les N images (et à chaque début de plan).
    pub top_up_every: u32,
    /// Écart moyen de luminance (vignette 16×16) au-delà duquel on coupe.
    pub cut_threshold: f32,
    /// Écart minimal entre deux points, en fraction du grand côté.
    pub min_distance: f32,
    /// Niveaux de pyramide.
    pub levels: usize,
    /// Un point vivant moins de N images est oublié (évite les clignotements).
    pub min_track_len: usize,
    pub klt: KltParams,
}

impl Default for TrackerConfig {
    fn default() -> Self {
        Self {
            max_tracks: 200,
            top_up_every: 4,
            cut_threshold: 0.1,
            min_distance: 0.015,
            levels: 4,
            min_track_len: 4,
            klt: KltParams::default(),
        }
    }
}

/// Trajectoire d'un point : `pts[i]` est sa position à l'image `start + i`.
#[derive(Debug, Clone, PartialEq)]
pub struct Track {
    pub id: u32,
    pub shot: u32,
    pub start: u32,
    /// Force de détection à la naissance, 0..1 (racine du score relatif).
    pub strength: f32,
    pub pts: Vec<[f32; 2]>,
}

impl Track {
    pub fn end(&self) -> u32 {
        self.start + self.pts.len() as u32
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Analysis {
    /// Taille de la grille d'analyse.
    pub width: u32,
    pub height: u32,
    pub frame_count: u32,
    /// Première image de chaque plan (commence par 0).
    pub cuts: Vec<u32>,
    pub tracks: Vec<Track>,
}

/// Point vivant à une image donnée.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Alive {
    pub id: u32,
    pub x: f32,
    pub y: f32,
    pub strength: f32,
    /// Images écoulées depuis la naissance du point.
    pub age: u32,
    /// Images restantes avant sa mort (0 = dernière image).
    pub remaining: u32,
    /// Images écoulées depuis le début du plan.
    pub shot_age: u32,
}

impl Analysis {
    /// Plan contenant l'image `frame` : (indice, première image).
    pub fn shot_at(&self, frame: u32) -> (usize, u32) {
        let i = self.cuts.partition_point(|&c| c <= frame).saturating_sub(1);
        (i, self.cuts.get(i).copied().unwrap_or(0))
    }

    /// Points vivants à l'image `frame`, triés par identifiant.
    pub fn alive_at(&self, frame: u32) -> Vec<Alive> {
        let shot_start = self.shot_at(frame).1;
        let mut out: Vec<Alive> = self
            .tracks
            .iter()
            .filter(|t| t.start <= frame && frame < t.end())
            .map(|t| {
                let i = (frame - t.start) as usize;
                Alive {
                    id: t.id,
                    x: t.pts[i][0],
                    y: t.pts[i][1],
                    strength: t.strength,
                    age: frame - t.start,
                    remaining: t.end() - 1 - frame,
                    shot_age: frame - shot_start,
                }
            })
            .collect();
        out.sort_by_key(|a| a.id);
        out
    }
}

/// Analyse incrémentale : une image après l'autre, dans l'ordre.
pub struct Tracker {
    cfg: TrackerConfig,
    w: usize,
    h: usize,
    frame: u32,
    last_top_up: u32,
    next_id: u32,
    prev: Option<(Vec<Gray>, Vec<f32>)>,
    /// Indices dans `tracks` des points vivants.
    active: Vec<usize>,
    cuts: Vec<u32>,
    tracks: Vec<Track>,
}

impl Tracker {
    pub fn new(w: usize, h: usize, cfg: TrackerConfig) -> Self {
        Self { cfg, w, h, frame: 0, last_top_up: 0, next_id: 0, prev: None, active: Vec::new(), cuts: Vec::new(), tracks: Vec::new() }
    }

    /// Ajoute l'image suivante (luminance perceptuelle 0..1, `w × h`).
    pub fn push(&mut self, lum: Vec<f32>) {
        assert_eq!(lum.len(), self.w * self.h, "taille d'image incohérente");
        let frame = self.frame;
        self.frame += 1;
        let thumb = thumbnail(&lum, self.w, self.h);
        let pyr = pyramid(Gray::new(self.w, self.h, lum.clone()), self.cfg.levels);

        let mut cut = self.prev.is_none();
        if let Some((ppyr, pthumb)) = &self.prev {
            let diff = thumb.iter().zip(pthumb).map(|(a, b)| (a - b).abs()).sum::<f32>() / thumb.len() as f32;
            if diff > self.cfg.cut_threshold {
                cut = true;
            } else if !self.active.is_empty() {
                let pts: Vec<(f32, f32)> = self.active.iter().map(|&i| {
                    let p = self.tracks[i].pts.last().unwrap();
                    (p[0], p[1])
                }).collect();
                let moved = track_points(ppyr, &pyr, &pts, &self.cfg.klt);
                let lost = moved.iter().filter(|q| q.is_none()).count();
                // Presque tout perdu d'un coup sur une image qui change : c'est une coupure.
                if self.active.len() >= 12 && lost as f32 > 0.85 * self.active.len() as f32 && diff > 0.4 * self.cfg.cut_threshold {
                    cut = true;
                } else {
                    let mut still = Vec::with_capacity(self.active.len());
                    for (&i, q) in self.active.iter().zip(&moved) {
                        if let Some(q) = q {
                            self.tracks[i].pts.push([q.0, q.1]);
                            still.push(i);
                        }
                    }
                    self.active = still;
                }
            }
        }
        if cut {
            self.active.clear();
            self.cuts.push(frame);
        }
        if cut || frame - self.last_top_up >= self.cfg.top_up_every {
            self.top_up(&lum, frame);
            self.last_top_up = frame;
        }
        self.prev = Some((pyr, thumb));
    }

    fn top_up(&mut self, lum: &[f32], frame: u32) {
        let max = self.cfg.max_tracks;
        if self.active.len() >= max {
            return;
        }
        let feats = detect_luma(lum, self.w, self.h, max * 2);
        let smax = feats.first().map(|f| f.score).unwrap_or(1.0).max(1e-12);
        let min_d = (self.cfg.min_distance * self.w.max(self.h) as f32).max(2.0);
        let margin = self.cfg.klt.radius as f32 + 1.0;
        let shot = self.cuts.len().saturating_sub(1) as u32;
        let mut taken: Vec<[f32; 2]> = self.active.iter().map(|&i| *self.tracks[i].pts.last().unwrap()).collect();
        for f in feats {
            if self.active.len() >= max {
                break;
            }
            if f.x < margin || f.y < margin || f.x > self.w as f32 - 1.0 - margin || f.y > self.h as f32 - 1.0 - margin {
                continue;
            }
            if taken.iter().any(|p| (p[0] - f.x).powi(2) + (p[1] - f.y).powi(2) < min_d * min_d) {
                continue;
            }
            taken.push([f.x, f.y]);
            self.active.push(self.tracks.len());
            self.tracks.push(Track {
                id: self.next_id,
                shot,
                start: frame,
                strength: (f.score / smax).clamp(0.0, 1.0).sqrt(),
                pts: vec![[f.x, f.y]],
            });
            self.next_id += 1;
        }
    }

    /// Nombre d'images déjà ajoutées.
    pub fn frames(&self) -> u32 {
        self.frame
    }

    /// Taille de la grille.
    pub fn size(&self) -> (usize, usize) {
        (self.w, self.h)
    }

    /// Nombre maximal de points suivis en même temps.
    pub fn max_tracks(&self) -> usize {
        self.cfg.max_tracks
    }

    /// Points vivants à la dernière image ajoutée (suivi en direct), triés par
    /// identifiant. L'avenir est inconnu : `remaining = u32::MAX`.
    pub fn alive_now(&self) -> Vec<Alive> {
        let Some(cur) = self.frame.checked_sub(1) else { return Vec::new() };
        let shot_start = self.cuts.last().copied().unwrap_or(0);
        let mut out: Vec<Alive> = self
            .active
            .iter()
            .map(|&i| {
                let t = &self.tracks[i];
                let p = t.pts.last().unwrap();
                Alive {
                    id: t.id,
                    x: p[0],
                    y: p[1],
                    strength: t.strength,
                    age: cur - t.start,
                    remaining: u32::MAX,
                    shot_age: cur - shot_start,
                }
            })
            .collect();
        out.sort_by_key(|a| a.id);
        out
    }

    pub fn finish(self) -> Analysis {
        let min_len = self.cfg.min_track_len;
        let last = self.frame;
        let tracks = self.tracks.into_iter().filter(|t| t.pts.len() >= min_len || t.end() == last).collect();
        Analysis { width: self.w as u32, height: self.h as u32, frame_count: self.frame, cuts: self.cuts, tracks }
    }
}

/// Moyennes de luminance sur une grille 16×16.
fn thumbnail(lum: &[f32], w: usize, h: usize) -> Vec<f32> {
    const N: usize = 16;
    let mut sum = vec![0.0f32; N * N];
    let mut cnt = vec![0u32; N * N];
    for y in 0..h {
        let by = y * N / h;
        for x in 0..w {
            let i = by * N + x * N / w;
            sum[i] += lum[y * w + x];
            cnt[i] += 1;
        }
    }
    sum.iter().zip(&cnt).map(|(s, &c)| if c > 0 { s / c as f32 } else { 0.0 }).collect()
}

// --- Sérialisation binaire ---------------------------------------------------
//
// "CFXT", version u32, width, height, frame_count, n_cuts, cuts…, n_tracks,
// puis par point : id, shot, start, strength (f32), len, len × (x, y) en u16
// au 1/16 de pixel. Tout en petit-boutiste.

const MAGIC: &[u8; 4] = b"CFXT";
const VERSION: u32 = 1;
const SUBPX: f32 = 16.0;

impl Analysis {
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(MAGIC);
        for v in [VERSION, self.width, self.height, self.frame_count, self.cuts.len() as u32] {
            b.extend_from_slice(&v.to_le_bytes());
        }
        for c in &self.cuts {
            b.extend_from_slice(&c.to_le_bytes());
        }
        b.extend_from_slice(&(self.tracks.len() as u32).to_le_bytes());
        let q = |v: f32| ((v * SUBPX).round().clamp(0.0, 65_535.0) as u16).to_le_bytes();
        for t in &self.tracks {
            for v in [t.id, t.shot, t.start] {
                b.extend_from_slice(&v.to_le_bytes());
            }
            b.extend_from_slice(&t.strength.to_le_bytes());
            b.extend_from_slice(&(t.pts.len() as u32).to_le_bytes());
            for p in &t.pts {
                b.extend_from_slice(&q(p[0]));
                b.extend_from_slice(&q(p[1]));
            }
        }
        b
    }

    pub fn from_bytes(b: &[u8]) -> Result<Analysis, String> {
        let mut r = Reader { b, i: 0 };
        if r.take(4)? != MAGIC {
            return Err("analyse de suivi : format inconnu".into());
        }
        let version = r.u32()?;
        if version != VERSION {
            return Err(format!("analyse de suivi : version {version} non prise en charge"));
        }
        let (width, height, frame_count) = (r.u32()?, r.u32()?, r.u32()?);
        let n_cuts = r.u32()? as usize;
        let cuts = (0..n_cuts).map(|_| r.u32()).collect::<Result<Vec<_>, _>>()?;
        let n_tracks = r.u32()? as usize;
        let mut tracks = Vec::with_capacity(n_tracks.min(1 << 20));
        for _ in 0..n_tracks {
            let (id, shot, start) = (r.u32()?, r.u32()?, r.u32()?);
            let strength = f32::from_le_bytes(r.take(4)?.try_into().unwrap());
            let len = r.u32()? as usize;
            let mut pts = Vec::with_capacity(len.min(1 << 20));
            for _ in 0..len {
                let x = u16::from_le_bytes(r.take(2)?.try_into().unwrap()) as f32 / SUBPX;
                let y = u16::from_le_bytes(r.take(2)?.try_into().unwrap()) as f32 / SUBPX;
                pts.push([x, y]);
            }
            tracks.push(Track { id, shot, start, strength, pts });
        }
        if r.i != b.len() {
            return Err("analyse de suivi : données en trop".into());
        }
        Ok(Analysis { width, height, frame_count, cuts, tracks })
    }
}

struct Reader<'a> {
    b: &'a [u8],
    i: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        let s = self.b.get(self.i..self.i + n).ok_or("analyse de suivi : fichier tronqué")?;
        self.i += n;
        Ok(s)
    }
    fn u32(&mut self) -> Result<u32, String> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }
}

#[cfg(test)]
mod tests {
    use super::super::op_tracking_klt::tests::texture;
    use super::*;

    const W: usize = 200;
    const H: usize = 150;

    fn frame(ox: f32, oy: f32) -> Vec<f32> {
        texture(W, H, ox, oy).d
    }

    /// Autre plan : texture décalée loin, plus un dégradé qui change la luminance moyenne.
    fn other_scene(ox: f32) -> Vec<f32> {
        texture(W, H, 57.0 + ox, 31.0).d.iter().enumerate().map(|(i, v)| v * 0.6 + 0.35 * ((i % W) as f32 / W as f32)).collect()
    }

    #[test]
    fn points_keep_their_id_and_follow_the_motion() {
        let mut t = Tracker::new(W, H, TrackerConfig::default());
        for k in 0..10 {
            t.push(frame(k as f32 * 1.2, k as f32 * -0.5));
        }
        let a = t.finish();
        assert_eq!(a.cuts, vec![0]);
        let first: Vec<&Track> = a.tracks.iter().filter(|t| t.start == 0).collect();
        assert!(first.len() >= 5, "{} points nés à l'image 0", first.len());
        // Les points nés à 0 et toujours vivants ont suivi le décalage.
        let long: Vec<&&Track> = first.iter().filter(|t| t.pts.len() == 10).collect();
        assert!(!long.is_empty());
        for t in long {
            let (p0, p9) = (t.pts[0], t.pts[9]);
            assert!((p9[0] - p0[0] - 10.8).abs() < 0.5 && (p9[1] - p0[1] + 4.5).abs() < 0.5, "{p0:?} → {p9:?}");
        }
        // Identifiants uniques.
        let mut ids: Vec<u32> = a.tracks.iter().map(|t| t.id).collect();
        ids.dedup();
        assert_eq!(ids.len(), a.tracks.len());
    }

    #[test]
    fn detects_cuts_and_restarts_points() {
        let mut t = Tracker::new(W, H, TrackerConfig::default());
        for k in 0..5 {
            t.push(frame(k as f32, 0.0));
        }
        for k in 0..5 {
            t.push(other_scene(k as f32));
        }
        let a = t.finish();
        assert_eq!(a.cuts, vec![0, 5]);
        assert!(a.tracks.iter().all(|t| t.end() <= 5 || t.start >= 5), "un point traverse la coupure");
        assert!(a.tracks.iter().any(|t| t.start == 5 && t.shot == 1));
        assert_eq!(a.shot_at(7), (1, 5));
        assert_eq!(a.alive_at(6).first().map(|p| p.shot_age), Some(1));
    }

    #[test]
    fn points_leaving_the_frame_die_and_are_replaced() {
        let mut t = Tracker::new(W, H, TrackerConfig::default());
        for k in 0..30 {
            t.push(frame(k as f32 * 3.0, 0.0));
        }
        let a = t.finish();
        assert_eq!(a.cuts, vec![0]);
        let m = TrackerConfig::default().klt.radius as f32;
        for tr in &a.tracks {
            assert!(tr.pts.iter().all(|p| p[0] >= m && p[0] <= W as f32 - 1.0 - m));
        }
        assert!(a.tracks.iter().any(|t| t.end() < 30), "aucun point n'est mort");
        assert!(a.tracks.iter().any(|t| t.start > 0), "aucun point n'est né en cours de plan");
        assert!(!a.alive_at(29).is_empty());
    }

    #[test]
    fn alive_at_reports_age_and_remaining() {
        let a = Analysis {
            width: 10,
            height: 10,
            frame_count: 6,
            cuts: vec![0],
            tracks: vec![Track { id: 7, shot: 0, start: 2, strength: 0.5, pts: vec![[1.0, 2.0], [3.0, 4.0], [5.0, 6.0]] }],
        };
        assert!(a.alive_at(1).is_empty() && a.alive_at(5).is_empty());
        let p = a.alive_at(3)[0];
        assert_eq!((p.id, p.x, p.y, p.age, p.remaining, p.shot_age), (7, 3.0, 4.0, 1, 1, 3));
    }

    #[test]
    fn binary_round_trip() {
        let mut t = Tracker::new(W, H, TrackerConfig::default());
        for k in 0..6 {
            t.push(frame(k as f32 * 0.7, 0.3 * k as f32));
        }
        let a = t.finish();
        let b = Analysis::from_bytes(&a.to_bytes()).unwrap();
        assert_eq!((b.width, b.height, b.frame_count, &b.cuts), (a.width, a.height, a.frame_count, &a.cuts));
        assert_eq!(b.tracks.len(), a.tracks.len());
        for (x, y) in a.tracks.iter().zip(&b.tracks) {
            assert_eq!((x.id, x.shot, x.start, x.strength, x.pts.len()), (y.id, y.shot, y.start, y.strength, y.pts.len()));
            for (p, q) in x.pts.iter().zip(&y.pts) {
                assert!((p[0] - q[0]).abs() <= 1.0 / 32.0 + 1e-6 && (p[1] - q[1]).abs() <= 1.0 / 32.0 + 1e-6);
            }
        }
        assert!(Analysis::from_bytes(b"CFXT").is_err());
        assert!(Analysis::from_bytes(&a.to_bytes()[..20]).is_err());
    }
}

/// Outil de mise au point (ignoré par défaut) : analyse une vraie vidéo.
/// `CFX_TRACK_VIDEO=<fichier> CFX_TRACK_OUT=<dossier> cargo test --lib real_video -- --ignored --nocapture`
#[cfg(test)]
mod real_video {
    use super::*;
    use std::io::Read;

    #[test]
    #[ignore]
    fn real_video() {
        let path = std::env::var("CFX_TRACK_VIDEO").expect("CFX_TRACK_VIDEO");
        let out = std::env::var("CFX_TRACK_OUT").expect("CFX_TRACK_OUT");
        let info = crate::io::video::probe(std::path::Path::new(&path)).unwrap();
        let k = (960.0 / info.width.max(info.height) as f64).min(1.0);
        let (w, h) = (((info.width as f64 * k).round() as usize) & !1, ((info.height as f64 * k).round() as usize) & !1);
        let mut child = crate::io::ffmpeg::ffmpeg()
            .args(["-v", "error", "-i", &path, "-vf", &format!("scale={w}:{h}"), "-pix_fmt", "gray", "-f", "rawvideo", "-"])
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        let mut stdout = child.stdout.take().unwrap();
        let mut buf = vec![0u8; w * h];
        let mut tracker = Tracker::new(w, h, TrackerConfig::default());
        let t0 = std::time::Instant::now();
        let mut frames: Vec<Vec<u8>> = Vec::new();
        while stdout.read_exact(&mut buf).is_ok() {
            tracker.push(buf.iter().map(|&v| v as f32 / 255.0).collect());
            frames.push(buf.clone());
        }
        let a = tracker.finish();
        let dt = t0.elapsed();
        let mean_len = a.tracks.iter().map(|t| t.pts.len()).sum::<usize>() as f64 / a.tracks.len().max(1) as f64;
        eprintln!(
            "{w}×{h}, {} images en {dt:?} ({:.1} ms/image) ; coupures (s) : {:?} ; {} points, vie moyenne {mean_len:.1} images",
            a.frame_count,
            dt.as_secs_f64() * 1000.0 / a.frame_count.max(1) as f64,
            a.cuts.iter().map(|&c| (c as f64 / info.fps * 100.0).round() / 100.0).collect::<Vec<_>>(),
            a.tracks.len()
        );
        std::fs::write(format!("{out}/analysis.cfxt"), a.to_bytes()).unwrap();
        // Quelques images avec points et traînées des 8 dernières images.
        for f in (0..a.frame_count).step_by(3) {
            let mut img = image::RgbImage::from_fn(w as u32, h as u32, |x, y| {
                let v = frames[f as usize][y as usize * w + x as usize];
                image::Rgb([v, v, v])
            });
            for t in &a.tracks {
                if !(t.start <= f && f < t.end()) {
                    continue;
                }
                let i = (f - t.start) as usize;
                for j in i.saturating_sub(8)..=i {
                    let p = t.pts[j];
                    let c = if j == i { [0, 255, 0] } else { [255, 40, 40] };
                    for dy in -1i32..=1 {
                        for dx in -1i32..=1 {
                            let (x, y) = (p[0].round() as i32 + dx, p[1].round() as i32 + dy);
                            if x >= 0 && y >= 0 && (x as usize) < w && (y as usize) < h {
                                img.put_pixel(x as u32, y as u32, image::Rgb(c));
                            }
                        }
                    }
                }
            }
            img.save(format!("{out}/f{f:04}.png")).unwrap();
        }
    }
}
