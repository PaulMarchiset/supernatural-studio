//! Informations utiles d'une photo ou d'une vidéo : appareil, objectif, réglages
//! de prise de vue, date, taille… (EXIF via rawler pour les RAW, kamadak-exif
//! pour JPEG / TIFF / PNG / HEIF ; ffprobe pour les vidéos).

use std::path::Path;

use serde::Serialize;

use super::{decode, video};

#[derive(Debug, Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub file_name: String,
    pub format: String,
    pub file_size: u64,
    pub camera: Option<String>,
    pub lens: Option<String>,
    /// Focale (mm).
    pub focal_length: Option<f32>,
    /// Ouverture (f/…).
    pub aperture: Option<f32>,
    /// Temps de pose, déjà formaté (« 1/250 s », « 2 s »).
    pub shutter: Option<String>,
    pub iso: Option<u32>,
    /// Correction d'exposition (IL).
    pub exposure_bias: Option<f32>,
    /// « Manuel », « Priorité ouverture »…
    pub program: Option<String>,
    pub flash: Option<bool>,
    /// Date de prise de vue, « AAAA:MM:JJ HH:MM:SS ».
    pub date: Option<String>,
    pub gps: Option<[f64; 2]>,
    pub artist: Option<String>,
    // Vidéo
    pub duration: Option<f64>,
    pub fps: Option<f64>,
    pub codec: Option<String>,
    pub has_audio: Option<bool>,
}

fn shutter_text(seconds: f64) -> String {
    if seconds <= 0.0 {
        return "—".into();
    }
    if seconds >= 0.3 {
        let s = (seconds * 10.0).round() / 10.0;
        return if s.fract() == 0.0 { format!("{s:.0} s") } else { format!("{s} s") };
    }
    format!("1/{} s", (1.0 / seconds).round() as u32)
}

fn program_text(p: u16) -> Option<String> {
    Some(
        match p {
            1 => "Manuel",
            2 => "Programme",
            3 => "Priorité ouverture",
            4 => "Priorité vitesse",
            5 => "Créatif",
            6 => "Action",
            7 => "Portrait",
            8 => "Paysage",
            _ => return None,
        }
        .into(),
    )
}

fn non_empty(s: &str) -> Option<String> {
    let t = s.trim().trim_matches('\0').trim();
    (!t.is_empty()).then(|| t.to_string())
}

pub fn media_info(path: &Path) -> Result<MediaInfo, String> {
    let mut info = MediaInfo {
        file_name: path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
        format: path.extension().map(|e| e.to_string_lossy().to_ascii_uppercase()).unwrap_or_default(),
        file_size: std::fs::metadata(path).map(|m| m.len()).unwrap_or(0),
        ..Default::default()
    };
    if video::is_video(path) {
        if let Ok(v) = video::probe(path) {
            info.duration = Some(v.duration);
            info.fps = Some(v.fps);
            info.codec = Some(v.codec);
            info.has_audio = Some(v.has_audio);
        }
        return Ok(info);
    }
    if decode::is_raw(path) {
        raw_exif(path, &mut info);
    } else {
        file_exif(path, &mut info);
    }
    Ok(info)
}

fn raw_exif(path: &Path, info: &mut MediaInfo) {
    let Ok(src) = rawler::rawsource::RawSource::new(path) else { return };
    let Ok(decoder) = rawler::get_decoder(&src) else { return };
    let Ok(md) = decoder.raw_metadata(&src, &rawler::decoders::RawDecodeParams::default()) else { return };
    let e = &md.exif;
    let r = |x: &rawler::formats::tiff::Rational| if x.d == 0 { None } else { Some(x.n as f64 / x.d as f64) };
    info.camera = non_empty(&format!("{} {}", md.make, md.model));
    info.lens = e
        .lens_model
        .as_deref()
        .and_then(non_empty)
        .or_else(|| md.lens.as_ref().map(|l| format!("{} {}", l.lens_make, l.lens_model)).and_then(|s| non_empty(&s)));
    info.focal_length = e.focal_length.as_ref().and_then(r).map(|v| v as f32);
    info.aperture = e.fnumber.as_ref().and_then(r).map(|v| v as f32);
    info.shutter = e.exposure_time.as_ref().and_then(r).map(shutter_text);
    info.iso = e.iso_speed_ratings.map(|v| v as u32).or(e.iso_speed).or(e.recommended_exposure_index);
    info.exposure_bias = e.exposure_bias.as_ref().and_then(|x| (x.d != 0).then(|| x.n as f32 / x.d as f32));
    info.program = e.exposure_program.and_then(program_text);
    info.flash = e.flash.map(|f| f & 1 == 1);
    info.date = e.date_time_original.as_deref().or(e.create_date.as_deref()).and_then(non_empty);
    info.artist = e.artist.as_deref().and_then(non_empty);
}

fn file_exif(path: &Path, info: &mut MediaInfo) {
    use exif::{In, Tag, Value};
    let Ok(file) = std::fs::File::open(path) else { return };
    let mut reader = std::io::BufReader::new(file);
    let Ok(ex) = exif::Reader::new().read_from_container(&mut reader) else { return };
    let field = |t: Tag| ex.get_field(t, In::PRIMARY);
    let text = |t: Tag| field(t).map(|f| f.display_value().to_string()).and_then(|s| non_empty(s.trim_matches('"')));
    let rational = |t: Tag| match field(t).map(|f| &f.value) {
        Some(Value::Rational(v)) if !v.is_empty() && v[0].denom != 0 => Some(v[0].to_f64()),
        Some(Value::SRational(v)) if !v.is_empty() && v[0].denom != 0 => Some(v[0].to_f64()),
        _ => None,
    };
    let uint = |t: Tag| field(t).and_then(|f| f.value.get_uint(0));

    info.camera = match (text(Tag::Make), text(Tag::Model)) {
        (Some(make), Some(model)) if model.starts_with(&make) => Some(model),
        (Some(make), Some(model)) => Some(format!("{make} {model}")),
        (a, b) => a.or(b),
    };
    info.lens = text(Tag::LensModel);
    info.focal_length = rational(Tag::FocalLength).map(|v| v as f32);
    info.aperture = rational(Tag::FNumber).map(|v| v as f32);
    info.shutter = rational(Tag::ExposureTime).map(shutter_text);
    info.iso = uint(Tag::PhotographicSensitivity);
    info.exposure_bias = rational(Tag::ExposureBiasValue).map(|v| v as f32);
    info.program = uint(Tag::ExposureProgram).and_then(|v| program_text(v as u16));
    info.flash = uint(Tag::Flash).map(|f| f & 1 == 1);
    info.date = text(Tag::DateTimeOriginal).or_else(|| text(Tag::DateTime));
    info.artist = text(Tag::Artist);

    // GPS en degrés décimaux.
    let dms = |t: Tag| match field(t).map(|f| &f.value) {
        Some(Value::Rational(v)) if v.len() >= 3 => Some(v[0].to_f64() + v[1].to_f64() / 60.0 + v[2].to_f64() / 3600.0),
        _ => None,
    };
    if let (Some(lat), Some(lon)) = (dms(Tag::GPSLatitude), dms(Tag::GPSLongitude)) {
        let s = if text(Tag::GPSLatitudeRef).as_deref() == Some("S") { -1.0 } else { 1.0 };
        let w = if text(Tag::GPSLongitudeRef).as_deref() == Some("W") { -1.0 } else { 1.0 };
        info.gps = Some([lat * s, lon * w]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shutter_format() {
        assert_eq!(shutter_text(1.0 / 250.0), "1/250 s");
        assert_eq!(shutter_text(2.0), "2 s");
        assert_eq!(shutter_text(0.5), "0.5 s");
    }
}
