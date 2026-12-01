//! Export : images fixes PNG / TIFF 16 bits, vidéo via ffmpeg
//! (MP4 H.264 pour Instagram, ProRes 422 HQ .mov pour DaVinci Resolve).
//!
//! Le front rend chaque trame en pleine résolution et l'envoie encodée sRGB.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use serde::Deserialize;

use super::ffmpeg;
use super::frame::{DType, FrameHeader};

/// Logiciel, écrit dans les métadonnées de chaque fichier exporté (Software du
/// PNG / TIFF, encoder de la vidéo), et mention « Made with » (Comment du PNG,
/// comment de la vidéo). Les crédits de l'auteur, saisis à l'export, vont dans
/// Author / Artist et Copyright.
pub const SOFTWARE: &str = concat!("Supernatural Studio ", env!("CARGO_PKG_VERSION"));
pub const MADE_WITH: &str = "Made with Supernatural Studio";

/// Crédits de l'auteur nettoyés : sans caractère de contrôle, 200 caractères au plus, None si vide.
fn clean_credit(credit: Option<&str>) -> Option<String> {
    let c: String = credit?.chars().filter(|c| !c.is_control()).take(200).collect();
    let c = c.trim();
    (!c.is_empty()).then(|| c.to_string())
}

/// Le TIFF n'accepte que l'ASCII : © → (c), lettres accentuées sans accent, le reste → ?.
fn ascii_fold(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if c.is_ascii() {
            out.push(c);
            continue;
        }
        let r = match c {
            '©' => "(c)",
            '®' => "(r)",
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' => "a",
            'À' | 'Á' | 'Â' | 'Ã' | 'Ä' | 'Å' => "A",
            'ç' => "c",
            'Ç' => "C",
            'è' | 'é' | 'ê' | 'ë' => "e",
            'È' | 'É' | 'Ê' | 'Ë' => "E",
            'ì' | 'í' | 'î' | 'ï' => "i",
            'Ì' | 'Í' | 'Î' | 'Ï' => "I",
            'ñ' => "n",
            'Ñ' => "N",
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' => "o",
            'Ò' | 'Ó' | 'Ô' | 'Õ' | 'Ö' | 'Ø' => "O",
            'ù' | 'ú' | 'û' | 'ü' => "u",
            'Ù' | 'Ú' | 'Û' | 'Ü' => "U",
            'ý' | 'ÿ' => "y",
            'œ' => "oe",
            'Œ' => "OE",
            'æ' => "ae",
            'Æ' => "AE",
            'ß' => "ss",
            '\u{2019}' | '\u{2018}' => "'",
            '\u{201C}' | '\u{201D}' | '«' | '»' => "\"",
            '\u{2013}' | '\u{2014}' => "-",
            _ => "?",
        };
        out.push_str(r);
    }
    out
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ImageFormat {
    Png,
    Tiff,
}

/// Écrit une image 16 bits (ou 8 bits si `dtype = u8`) à partir d'une trame sRGB.
///
/// - PNG : 8 ou 16 bits, marqueur sRGB, résolution d'impression (pHYs).
/// - TIFF : 8 / 16 bits (sRGB) ou 32 bits flottant (lumière linéaire), LZW,
///   résolution d'impression et profil ICC intégré (sRGB ou sRGB linéaire).
pub fn write_image(path: &Path, format: ImageFormat, header: &FrameHeader, data: &[u8], dpi: Option<f32>, credit: Option<&str>) -> Result<(), String> {
    let credit = clean_credit(credit);
    let res = match format {
        ImageFormat::Png => write_png(path, header, data, dpi, credit.as_deref()),
        ImageFormat::Tiff => write_tiff(path, header, data, dpi, credit.as_deref()),
    };
    res.map_err(|e| format!("écriture {} : {e}", path.display()))
}

fn write_png(path: &Path, header: &FrameHeader, data: &[u8], dpi: Option<f32>, credit: Option<&str>) -> Result<(), String> {
    let depth = match header.dtype {
        DType::U8 => png::BitDepth::Eight,
        DType::U16 => png::BitDepth::Sixteen,
        other => return Err(format!("le PNG ne prend pas les pixels {other:?} (utiliser le TIFF 32 bits)")),
    };
    let file = std::io::BufWriter::new(std::fs::File::create(path).map_err(|e| e.to_string())?);
    let mut enc = png::Encoder::new(file, header.width, header.height);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(depth);
    enc.set_source_srgb(png::SrgbRenderingIntent::Perceptual);
    enc.add_text_chunk("Software".into(), SOFTWARE.into()).map_err(|e| e.to_string())?;
    enc.add_text_chunk("Comment".into(), MADE_WITH.into()).map_err(|e| e.to_string())?;
    if let Some(c) = credit {
        // iTXt : UTF-8 (le tEXt est limité au Latin-1).
        enc.add_itxt_chunk("Author".into(), c.into()).map_err(|e| e.to_string())?;
        enc.add_itxt_chunk("Copyright".into(), c.into()).map_err(|e| e.to_string())?;
    }
    if let Some(dpi) = dpi.filter(|d| *d > 0.0) {
        let ppm = (dpi as f64 / 0.0254).round() as u32;
        enc.set_pixel_dims(Some(png::PixelDimensions { xppu: ppm, yppu: ppm, unit: png::Unit::Meter }));
    }
    let mut writer = enc.write_header().map_err(|e| e.to_string())?;
    if depth == png::BitDepth::Sixteen {
        // Le PNG stocke le 16 bits en big-endian ; la trame est en little-endian.
        let mut be = data.to_vec();
        for c in be.chunks_exact_mut(2) {
            c.swap(0, 1);
        }
        writer.write_image_data(&be).map_err(|e| e.to_string())
    } else {
        writer.write_image_data(data).map_err(|e| e.to_string())
    }
}

fn write_tiff(path: &Path, header: &FrameHeader, data: &[u8], dpi: Option<f32>, credit: Option<&str>) -> Result<(), String> {
    use tiff::encoder::{colortype, Compression, Predictor, Rational, TiffEncoder};
    use tiff::tags::{ResolutionUnit, Tag};

    let file = std::io::BufWriter::new(std::fs::File::create(path).map_err(|e| e.to_string())?);
    let (w, h) = (header.width, header.height);
    let float = header.dtype == DType::F32;
    let mut enc = TiffEncoder::new(file).map_err(|e| e.to_string())?.with_compression(Compression::Lzw);
    // Le prédicteur horizontal n'est pas pris en charge pour les flottants.
    if !float {
        enc = enc.with_predictor(Predictor::Horizontal);
    }
    let icc = super::icc::srgb_profile(float);
    let credit = credit.map(ascii_fold);
    let resolution = dpi.filter(|d| *d > 0.0).map(|d| Rational { n: (d * 100.0).round() as u32, d: 100 });

    macro_rules! write {
        ($ct:ty, $px:expr) => {{
            let mut img = enc.new_image::<$ct>(w, h).map_err(|e| e.to_string())?;
            if let Some(r) = resolution.clone() {
                img.resolution(ResolutionUnit::Inch, r);
            }
            img.encoder().write_tag(Tag::IccProfile, &icc[..]).map_err(|e| e.to_string())?;
            img.encoder().write_tag(Tag::Software, SOFTWARE).map_err(|e| e.to_string())?;
            if let Some(c) = credit.as_deref() {
                img.encoder().write_tag(Tag::Artist, c).map_err(|e| e.to_string())?;
                img.encoder().write_tag(Tag::Copyright, c).map_err(|e| e.to_string())?;
            }
            img.write_data(&$px).map_err(|e| e.to_string())
        }};
    }
    match header.dtype {
        DType::U8 => write!(colortype::RGBA8, data),
        DType::U16 => write!(colortype::RGBA16, data.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<u16>>()),
        DType::F32 => write!(colortype::RGBA32Float, data.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect::<Vec<f32>>()),
        other => Err(format!("type de pixels non exportable : {other:?}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::io::frame::ColorSpace;

    #[test]
    fn writes_png16_and_tiff_with_dpi() {
        let dir = std::env::temp_dir().join("ss-export-test");
        std::fs::create_dir_all(&dir).unwrap();
        let h16 = FrameHeader::new(2, 1, DType::U16, ColorSpace::Srgb);
        let px16: Vec<u8> = [0u16, 1000, 30000, 65535, 65535, 0, 12345, 65535].iter().flat_map(|v| v.to_le_bytes()).collect();
        write_image(&dir.join("a.png"), ImageFormat::Png, &h16, &px16, Some(300.0), Some("© 2026 Zoé")).unwrap();
        write_image(&dir.join("a.tif"), ImageFormat::Tiff, &h16, &px16, Some(300.0), Some("© 2026 Zoé")).unwrap();
        // Relecture : valeurs 16 bits intactes.
        let back = image::open(dir.join("a.png")).unwrap().to_rgba16();
        assert_eq!(back.get_pixel(0, 0).0, [0, 1000, 30000, 65535]);
        let back = image::open(dir.join("a.tif")).unwrap().to_rgba16();
        assert_eq!(back.get_pixel(1, 0).0, [65535, 0, 12345, 65535]);

        // Crédits : Software / Comment du PNG, Software du TIFF.
        let png = png::Decoder::new(std::io::BufReader::new(std::fs::File::open(dir.join("a.png")).unwrap())).read_info().unwrap();
        let text: Vec<(String, String)> = png.info().uncompressed_latin1_text.iter().map(|c| (c.keyword.clone(), c.text.clone())).collect();
        assert!(text.contains(&("Software".into(), SOFTWARE.into())));
        assert!(text.contains(&("Comment".into(), MADE_WITH.into())));
        let utf8: Vec<(String, String)> = png.info().utf8_text.iter().map(|c| (c.keyword.clone(), c.get_text().unwrap())).collect();
        assert!(utf8.contains(&("Author".into(), "© 2026 Zoé".into())));
        assert!(utf8.contains(&("Copyright".into(), "© 2026 Zoé".into())));
        let mut tif = tiff::decoder::Decoder::new(std::fs::File::open(dir.join("a.tif")).unwrap()).unwrap();
        assert_eq!(tif.get_tag_ascii_string(tiff::tags::Tag::Software).unwrap(), SOFTWARE);
        assert_eq!(tif.get_tag_ascii_string(tiff::tags::Tag::Artist).unwrap(), "(c) 2026 Zoe");
        assert_eq!(clean_credit(Some("  \n ")), None);

        let hf = FrameHeader::new(1, 1, DType::F32, ColorSpace::Linear);
        let pxf: Vec<u8> = [0.18f32, 2.5, 0.0, 1.0].iter().flat_map(|v| v.to_le_bytes()).collect();
        write_image(&dir.join("f.tif"), ImageFormat::Tiff, &hf, &pxf, Some(300.0), None).unwrap();
        let back = image::open(dir.join("f.tif")).unwrap().to_rgba32f();
        assert!((back.get_pixel(0, 0).0[1] - 2.5).abs() < 1e-6, "valeur HDR conservée");
    }
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum VideoCodec {
    /// MP4 H.264 yuv420p (Instagram, web).
    H264,
    /// MOV ProRes 422 HQ 10 bits (DaVinci Resolve).
    Prores,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoExportOptions {
    pub path: PathBuf,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub codec: VideoCodec,
    /// Sons à mixer (son de la vidéo principale, pistes son) ; vide = sans son.
    #[serde(default)]
    pub sounds: Vec<super::sound::SoundInput>,
    /// Crédits de l'auteur (metadata artist / copyright).
    #[serde(default)]
    pub credit: Option<String>,
}

impl VideoExportOptions {
    /// Type de pixels attendu par trame : u8 pour H.264, u16 pour ProRes.
    pub fn frame_dtype(&self) -> DType {
        match self.codec {
            VideoCodec::H264 => DType::U8,
            VideoCodec::Prores => DType::U16,
        }
    }
}

struct Encoder {
    child: Child,
    stdin: Option<ChildStdin>,
    stderr: Arc<Mutex<String>>,
    opts: VideoExportOptions,
    frames: u64,
}

#[derive(Default)]
pub struct Encoders {
    next: AtomicU32,
    encoders: Mutex<HashMap<u32, Arc<Mutex<Encoder>>>>,
}

impl Encoders {
    pub fn begin(&self, opts: VideoExportOptions) -> Result<u32, String> {
        let pix_in = match opts.codec {
            VideoCodec::H264 => "rgba",
            VideoCodec::Prores => "rgba64le",
        };
        let mut cmd = ffmpeg::ffmpeg();
        cmd.args(["-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", pix_in])
            .args(["-s", &format!("{}x{}", opts.width, opts.height)])
            .args(["-framerate", &format!("{}", opts.fps), "-i", "-"]);
        let has_audio = !opts.sounds.is_empty();
        if has_audio {
            let (inputs, graph) = super::sound::mix_args(&opts.sounds, 1);
            cmd.args(inputs).args(["-filter_complex", &graph, "-map", "0:v:0", "-map", "[aout]"]);
        }
        match opts.codec {
            VideoCodec::H264 => {
                cmd.args([
                    "-vf",
                    "crop=trunc(iw/2)*2:trunc(ih/2)*2,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "slow",
                    "-crf",
                    "17",
                    "-profile:v",
                    "high",
                    "-color_primaries",
                    "bt709",
                    "-color_trc",
                    "bt709",
                    "-colorspace",
                    "bt709",
                    "-movflags",
                    "+faststart",
                ]);
                if has_audio {
                    cmd.args(["-c:a", "aac", "-b:a", "192k"]);
                }
            }
            VideoCodec::Prores => {
                cmd.args([
                    "-vf",
                    "crop=trunc(iw/2)*2:trunc(ih/2)*2,scale=out_color_matrix=bt709:out_range=tv,format=yuv422p10le",
                    "-c:v",
                    "prores_ks",
                    "-profile:v",
                    "3",
                    "-vendor",
                    "apl0",
                    "-color_primaries",
                    "bt709",
                    "-color_trc",
                    "bt709",
                    "-colorspace",
                    "bt709",
                ]);
                if has_audio {
                    cmd.args(["-c:a", "pcm_s16le"]);
                }
            }
        }
        if has_audio {
            // Le son est prolongé de silence (apad) : l'export s'arrête avec la dernière image.
            cmd.arg("-shortest");
        }
        // ffmpeg n'écrase pas un « encoder » donné (AV_DICT_DONT_OVERWRITE).
        cmd.args(["-metadata", &format!("encoder={SOFTWARE}"), "-metadata", &format!("comment={MADE_WITH}")]);
        if let Some(c) = clean_credit(opts.credit.as_deref()) {
            cmd.args(["-metadata", &format!("artist={c}"), "-metadata", &format!("copyright={c}")]);
        }
        cmd.arg(&opts.path);

        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(ffmpeg::not_found_hint)?;
        let stdin = child.stdin.take();
        let stderr = Arc::new(Mutex::new(String::new()));
        if let Some(mut err) = child.stderr.take() {
            let sink = stderr.clone();
            std::thread::spawn(move || {
                let mut s = String::new();
                let _ = err.read_to_string(&mut s);
                *sink.lock().unwrap() = s;
            });
        }
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        self.encoders
            .lock()
            .unwrap()
            .insert(id, Arc::new(Mutex::new(Encoder { child, stdin, stderr, opts, frames: 0 })));
        Ok(id)
    }

    fn get(&self, id: u32) -> Result<Arc<Mutex<Encoder>>, String> {
        self.encoders.lock().unwrap().get(&id).cloned().ok_or_else(|| "export vidéo inconnu".into())
    }

    pub fn write_frame(&self, id: u32, header: &FrameHeader, data: &[u8]) -> Result<u64, String> {
        let enc = self.get(id)?;
        let mut enc = enc.lock().unwrap();
        if header.width != enc.opts.width || header.height != enc.opts.height {
            return Err(format!(
                "trame {}x{} au lieu de {}x{}",
                header.width, header.height, enc.opts.width, enc.opts.height
            ));
        }
        if header.dtype != enc.opts.frame_dtype() {
            return Err(format!("trame {:?} au lieu de {:?}", header.dtype, enc.opts.frame_dtype()));
        }
        let stdin = enc.stdin.as_mut().ok_or("export déjà terminé")?;
        if let Err(e) = stdin.write_all(data) {
            let log = enc.stderr.lock().unwrap().clone();
            return Err(format!("ffmpeg a refusé la trame : {e}\n{log}"));
        }
        enc.frames += 1;
        Ok(enc.frames)
    }

    /// Ferme l'entrée, attend ffmpeg. `cancel` supprime le fichier partiel.
    pub fn finish(&self, id: u32, cancel: bool) -> Result<u64, String> {
        let enc = self.encoders.lock().unwrap().remove(&id).ok_or("export vidéo inconnu")?;
        let mut enc = enc.lock().unwrap();
        enc.stdin.take();
        if cancel {
            let _ = enc.child.kill();
        }
        let status = enc.child.wait().map_err(|e| e.to_string())?;
        // Laisse au thread stderr le temps de finir sa lecture.
        std::thread::sleep(std::time::Duration::from_millis(50));
        if cancel {
            let _ = std::fs::remove_file(&enc.opts.path);
            return Ok(enc.frames);
        }
        if !status.success() {
            return Err(format!("ffmpeg a échoué : {}", enc.stderr.lock().unwrap()));
        }
        Ok(enc.frames)
    }
}
