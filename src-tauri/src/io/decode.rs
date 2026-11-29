//! Décodage des images fixes : JPEG / PNG / TIFF (crate `image`) et RAW (crate
//! `rawler`, issue de dnglab). Sortie : RGBA linéaire (primaires sRGB) en f16,
//! plus l'aperçu JPEG embarqué des RAW pour un affichage instantané.
//!
//! Développement (balance des blancs, exposition) : le RAW est dématricé une
//! seule fois en espace caméra, puis gardé en cache. Chaque appel applique la
//! balance des blancs en espace caméra, la matrice caméra → sRGB linéaire et
//! l'exposition. Déplacer un curseur ne relance donc pas le dématriçage.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use rawler::imgop::develop::{Intermediate, ProcessingStep, RawDevelop};
use rawler::imgop::xyz::{Illuminant, SRGB_TO_XYZ_D65};
use rawler::Orientation;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use super::frame::{self, ColorSpace, DType, FrameHeader};

const RAW_EXTENSIONS: &[&str] = &[
    "arw", "srf", "sr2", "dng", "cr2", "cr3", "crw", "nef", "nrw", "raf", "orf", "rw2", "pef", "srw", "3fr",
    "iiq", "erf", "mos", "mrw", "kdc", "dcr",
];

pub fn is_raw(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| RAW_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// Réglages de développement appliqués au décodage.
#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct DevelopParams {
    /// Exposition en IL (EV), 0 = neutre.
    pub exposure: f32,
    /// Température relative au « tel quel », -100 (froid) … +100 (chaud).
    pub temperature: f32,
    /// Teinte relative, -100 (vert) … +100 (magenta).
    pub tint: f32,
}

impl DevelopParams {
    fn user_multipliers(&self) -> [f32; 3] {
        let t = self.temperature / 100.0;
        let n = self.tint / 100.0;
        [2f32.powf(0.6 * t), 2f32.powf(-0.4 * n), 2f32.powf(-0.6 * t)]
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SourceKind {
    Raw,
    Raster,
}

/// Plan RGB f32 (+ alpha optionnel).
#[derive(Clone)]
struct Plane {
    width: usize,
    height: usize,
    rgb: Vec<[f32; 3]>,
    alpha: Option<Vec<f32>>,
}

/// Image décodée gardée en cache côté Rust.
pub struct Decoded {
    pub path: PathBuf,
    pub kind: SourceKind,
    pub camera: Option<String>,
    full: Plane,
    /// Balance « tel quel » normalisée (min = 1), espace caméra. [1,1,1] hors RAW.
    as_shot_wb: [f32; 3],
    /// Matrice espace caméra → sRGB linéaire. Identité hors RAW.
    cam_to_rgb: [[f32; 3]; 3],
    previews: Mutex<Vec<(u32, Arc<Plane>)>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodedInfo {
    pub kind: SourceKind,
    pub full_width: u32,
    pub full_height: u32,
    pub camera: Option<String>,
    pub as_shot_wb: [f32; 3],
}

impl Decoded {
    pub fn info(&self) -> DecodedInfo {
        DecodedInfo {
            kind: self.kind,
            full_width: self.full.width as u32,
            full_height: self.full.height as u32,
            camera: self.camera.clone(),
            as_shot_wb: self.as_shot_wb,
        }
    }

    /// Plan réduit pour tenir dans `max_size` (côté le plus long), mis en cache.
    fn plane_for(&self, max_size: Option<u32>) -> Arc<Plane> {
        let long = self.full.width.max(self.full.height) as u32;
        let Some(max) = max_size.filter(|m| *m < long) else {
            return Arc::new(self.full.clone());
        };
        let mut cache = self.previews.lock().unwrap();
        if let Some((_, p)) = cache.iter().find(|(m, _)| *m == max) {
            return p.clone();
        }
        let factor = (long as f32 / max as f32).ceil() as usize;
        let p = Arc::new(box_downscale(&self.full, factor.max(1)));
        cache.push((max, p.clone()));
        if cache.len() > 3 {
            cache.remove(0);
        }
        p
    }

    /// Applique le développement et renvoie une trame RGBA f16 linéaire.
    pub fn develop(&self, params: &DevelopParams, max_size: Option<u32>) -> Vec<u8> {
        let plane = self.plane_for(max_size);
        let gain = 2f32.powf(params.exposure);
        let user = params.user_multipliers();
        let mut rgba = vec![0f32; plane.width * plane.height * 4];

        match self.kind {
            SourceKind::Raw => {
                let mut wb = [0f32; 3];
                for c in 0..3 {
                    wb[c] = self.as_shot_wb[c] * user[c];
                }
                let min = wb.iter().cloned().fold(f32::INFINITY, f32::min).max(1e-6);
                for c in &mut wb {
                    *c /= min;
                }
                let m = self.cam_to_rgb;
                rgba.par_chunks_mut(4).zip(plane.rgb.par_iter()).for_each(|(o, p)| {
                    // Écrêtage en espace caméra après balance : les hautes
                    // lumières saturées restent neutres au lieu de virer au magenta.
                    let r = (p[0] * wb[0]).min(1.0);
                    let g = (p[1] * wb[1]).min(1.0);
                    let b = (p[2] * wb[2]).min(1.0);
                    for c in 0..3 {
                        o[c] = ((m[c][0] * r + m[c][1] * g + m[c][2] * b) * gain).max(0.0);
                    }
                    o[3] = 1.0;
                });
            }
            SourceKind::Raster => {
                let norm = user[1];
                let mul = [user[0] / norm * gain, gain, user[2] / norm * gain];
                rgba.par_chunks_mut(4).enumerate().for_each(|(i, o)| {
                    let p = plane.rgb[i];
                    o[0] = p[0] * mul[0];
                    o[1] = p[1] * mul[1];
                    o[2] = p[2] * mul[2];
                    o[3] = plane.alpha.as_ref().map(|a| a[i]).unwrap_or(1.0);
                });
            }
        }

        let header = FrameHeader::new(plane.width as u32, plane.height as u32, DType::F16, ColorSpace::Linear)
            .with_meta(serde_json::to_value(self.info()).unwrap());
        frame::pack(&header, &frame::f32_to_f16_bytes(&rgba))
    }
}

/// Décode un fichier (RAW ou image classique) vers le cache de développement.
pub fn decode(path: &Path) -> Result<Decoded, String> {
    if is_raw(path) {
        decode_raw(path)
    } else {
        decode_raster(path)
    }
}

fn decode_raster(path: &Path) -> Result<Decoded, String> {
    use image::ImageDecoder;
    let reader = image::ImageReader::open(path)
        .map_err(|e| format!("ouverture impossible : {e}"))?
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let mut decoder = reader.into_decoder().map_err(|e| format!("format non pris en charge : {e}"))?;
    let orientation = decoder.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut img = image::DynamicImage::from_decoder(decoder).map_err(|e| format!("décodage : {e}"))?;
    img.apply_orientation(orientation);

    let has_alpha = img.color().has_alpha();
    let buf = img.to_rgba32f();
    let (w, h) = (buf.width() as usize, buf.height() as usize);
    let raw = buf.into_raw();
    // Hypothèse : fichiers encodés sRGB (pas de gestion ICC pour l'instant).
    let rgb: Vec<[f32; 3]> = raw
        .par_chunks_exact(4)
        .map(|p| [srgb_to_linear(p[0]), srgb_to_linear(p[1]), srgb_to_linear(p[2])])
        .collect();
    let alpha = has_alpha.then(|| raw.chunks_exact(4).map(|p| p[3]).collect());

    Ok(Decoded {
        path: path.to_path_buf(),
        kind: SourceKind::Raster,
        camera: None,
        full: Plane { width: w, height: h, rgb, alpha },
        as_shot_wb: [1.0; 3],
        cam_to_rgb: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
        previews: Mutex::new(Vec::new()),
    })
}

fn decode_raw(path: &Path) -> Result<Decoded, String> {
    let raw = rawler::decode_file(path).map_err(|e| format!("RAW illisible : {e}"))?;
    let camera = Some(format!("{} {}", raw.clean_make, raw.clean_model).trim().to_string());

    // Dématriçage seul : balance et calibration sont faites par `develop`.
    let dev = RawDevelop::new_with(&[
        ProcessingStep::Rescale,
        ProcessingStep::Demosaic,
        ProcessingStep::FujiRotate,
        ProcessingStep::CropActiveArea,
        ProcessingStep::CropDefault,
    ]);
    let inter = dev.develop_intermediate(&raw).map_err(|e| format!("dématriçage : {e}"))?;
    let (w, h, rgb) = match inter {
        Intermediate::ThreeColor(px) => (px.width, px.height, px.data),
        Intermediate::Monochrome(px) => (px.width, px.height, px.data.iter().map(|v| [*v, *v, *v]).collect()),
        Intermediate::FourColor(_) => {
            return Err("capteur 4 couleurs non pris en charge pour l'instant".into());
        }
    };

    let mut wb = if raw.wb_coeffs[0].is_nan() { [1.0, 1.0, 1.0] } else { [raw.wb_coeffs[0], raw.wb_coeffs[1], raw.wb_coeffs[2]] };
    let min = wb.iter().cloned().fold(f32::INFINITY, f32::min).max(1e-6);
    for c in &mut wb {
        *c /= min;
    }

    let cam_to_rgb = camera_matrix(&raw);
    let (rgb, w, h) = orient(&rgb, w, h, raw.orientation);

    Ok(Decoded {
        path: path.to_path_buf(),
        kind: SourceKind::Raw,
        camera,
        full: Plane { width: w, height: h, rgb, alpha: None },
        as_shot_wb: wb,
        cam_to_rgb,
        previews: Mutex::new(Vec::new()),
    })
}

/// Matrice caméra → sRGB linéaire, méthode dcraw : rgb_cam = inverse(normalise(xyz_cam · srgb_xyz)).
fn camera_matrix(raw: &rawler::RawImage) -> [[f32; 3]; 3] {
    let found = raw.color_matrix_find_first([
        Illuminant::D65,
        Illuminant::D50,
        Illuminant::D55,
        Illuminant::Daylight,
        Illuminant::A,
    ]);
    let Some((illu, m)) = found.filter(|(_, m)| m.len() >= 9) else {
        return [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    };
    let mut xyz2cam = [[0f32; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            xyz2cam[i][j] = m[i * 3 + j];
        }
    }
    if illu != Illuminant::D65 {
        xyz2cam = rawler::imgop::chromatic_adaption::adapt_bradford(&illu, &Illuminant::D65, &xyz2cam);
    }
    let mut rgb2cam = mul3(&xyz2cam, &SRGB_TO_XYZ_D65);
    for row in &mut rgb2cam {
        let s: f32 = row.iter().sum();
        if s.abs() > 1e-9 {
            for v in row.iter_mut() {
                *v /= s;
            }
        }
    }
    inv3(&rgb2cam).unwrap_or([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]])
}

fn mul3(a: &[[f32; 3]; 3], b: &[[f32; 3]; 3]) -> [[f32; 3]; 3] {
    let mut r = [[0f32; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            r[i][j] = (0..3).map(|k| a[i][k] * b[k][j]).sum();
        }
    }
    r
}

fn inv3(m: &[[f32; 3]; 3]) -> Option<[[f32; 3]; 3]> {
    let [a, b, c] = m[0];
    let [d, e, f] = m[1];
    let [g, h, i] = m[2];
    let det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if det.abs() < 1e-12 {
        return None;
    }
    let s = 1.0 / det;
    Some([
        [(e * i - f * h) * s, (c * h - b * i) * s, (b * f - c * e) * s],
        [(f * g - d * i) * s, (a * i - c * g) * s, (c * d - a * f) * s],
        [(d * h - e * g) * s, (b * g - a * h) * s, (a * e - b * d) * s],
    ])
}

/// Réoriente selon le tag EXIF. Renvoie (pixels, largeur, hauteur).
fn orient<T: Copy + Send + Sync>(src: &[T], w: usize, h: usize, o: Orientation) -> (Vec<T>, usize, usize) {
    let swap = matches!(o, Orientation::Transpose | Orientation::Rotate90 | Orientation::Transverse | Orientation::Rotate270);
    let (ow, oh) = if swap { (h, w) } else { (w, h) };
    if matches!(o, Orientation::Normal | Orientation::Unknown) {
        return (src.to_vec(), w, h);
    }
    let out: Vec<T> = (0..ow * oh)
        .into_par_iter()
        .map(|i| {
            let (ox, oy) = (i % ow, i / ow);
            let (x, y) = match o {
                Orientation::HorizontalFlip => (w - 1 - ox, oy),
                Orientation::Rotate180 => (w - 1 - ox, h - 1 - oy),
                Orientation::VerticalFlip => (ox, h - 1 - oy),
                Orientation::Transpose => (oy, ox),
                Orientation::Rotate90 => (oy, h - 1 - ox),
                Orientation::Transverse => (w - 1 - oy, h - 1 - ox),
                Orientation::Rotate270 => (w - 1 - oy, ox),
                _ => (ox, oy),
            };
            src[y * w + x]
        })
        .collect();
    (out, ow, oh)
}

fn box_downscale(src: &Plane, f: usize) -> Plane {
    let (w, h) = ((src.width / f).max(1), (src.height / f).max(1));
    let norm = 1.0 / (f * f) as f32;
    let rgb: Vec<[f32; 3]> = (0..w * h)
        .into_par_iter()
        .map(|i| {
            let (x, y) = (i % w, i / w);
            let mut acc = [0f32; 3];
            for yy in y * f..(y * f + f).min(src.height) {
                let row = yy * src.width;
                for xx in x * f..(x * f + f).min(src.width) {
                    let p = src.rgb[row + xx];
                    acc[0] += p[0];
                    acc[1] += p[1];
                    acc[2] += p[2];
                }
            }
            [acc[0] * norm, acc[1] * norm, acc[2] * norm]
        })
        .collect();
    let alpha = src.alpha.as_ref().map(|a| {
        (0..w * h)
            .map(|i| {
                let (x, y) = (i % w, i / w);
                let mut s = 0.0;
                for yy in y * f..(y * f + f).min(src.height) {
                    for xx in x * f..(x * f + f).min(src.width) {
                        s += a[yy * src.width + xx];
                    }
                }
                s * norm
            })
            .collect()
    });
    Plane { width: w, height: h, rgb, alpha }
}

pub fn srgb_to_linear(v: f32) -> f32 {
    if v <= 0.04045 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}

/// Aperçu JPEG embarqué d'un RAW, en RGBA8 sRGB, réduit à `max_size`.
/// Renvoie `None` si le fichier n'est pas un RAW ou n'a pas d'aperçu.
pub fn embedded_preview(path: &Path, max_size: u32) -> Result<Option<Vec<u8>>, String> {
    if !is_raw(path) {
        return Ok(None);
    }
    let src = rawler::rawsource::RawSource::new(path).map_err(|e| e.to_string())?;
    let decoder = rawler::get_decoder(&src).map_err(|e| e.to_string())?;
    let params = rawler::decoders::RawDecodeParams::default();
    let img = decoder
        .full_image(&src, &params)
        .ok()
        .flatten()
        .or_else(|| decoder.preview_image(&src, &params).ok().flatten())
        .or_else(|| decoder.thumbnail_image(&src, &params).ok().flatten());
    let Some(img) = img else { return Ok(None) };
    let orientation = decoder
        .raw_metadata(&src, &params)
        .ok()
        .and_then(|md| md.exif.orientation)
        .map(Orientation::from_u16)
        .unwrap_or(Orientation::Normal);

    let img = if img.width().max(img.height()) > max_size {
        img.resize(max_size, max_size, image::imageops::FilterType::Triangle)
    } else {
        img
    };
    let rgba = img.to_rgba8();
    let (w, h) = (rgba.width() as usize, rgba.height() as usize);
    let px: Vec<[u8; 4]> = rgba.into_raw().chunks_exact(4).map(|c| [c[0], c[1], c[2], c[3]]).collect();
    let (px, w, h) = orient(&px, w, h, orientation);
    let bytes: Vec<u8> = px.into_iter().flatten().collect();
    let header = FrameHeader::new(w as u32, h as u32, DType::U8, ColorSpace::Srgb);
    Ok(Some(frame::pack(&header, &bytes)))
}
