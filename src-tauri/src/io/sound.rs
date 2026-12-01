//! Son : décodage pour l'aperçu (PCM 16 bits stéréo 48 kHz, via ffmpeg) et
//! mixage à l'export (graphe de filtres ffmpeg : découpe, volume, fondus,
//! décalage sur la timeline, puis mélange).

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::Deserialize;

use super::ffmpeg;

pub const RATE: u32 = 48_000;

/// Son d'un fichier (vidéo ou audio) en PCM s16le stéréo 48 kHz.
pub fn decode_pcm(path: &Path) -> Result<Vec<u8>, String> {
    let mut child = ffmpeg::ffmpeg()
        .args(["-v", "error", "-nostdin", "-i"])
        .arg(path)
        .args(["-vn", "-ac", "2", "-ar", &RATE.to_string(), "-f", "s16le", "-"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(ffmpeg::not_found_hint)?;
    let mut out = Vec::new();
    child.stdout.take().unwrap().read_to_end(&mut out).map_err(|e| e.to_string())?;
    let mut err = String::new();
    if let Some(mut e) = child.stderr.take() {
        let _ = e.read_to_string(&mut err);
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    if !status.success() && out.is_empty() {
        return Err(format!("son illisible : {}", err.trim()));
    }
    Ok(out)
}

/// Un son à mixer : fichier, début dans le fichier, instant et durée sur la timeline, gain et fondus.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundInput {
    pub path: PathBuf,
    /// Début dans le fichier (s).
    pub offset: f64,
    /// Instant de la timeline (s).
    pub at: f64,
    /// Durée jouée (s).
    pub length: f64,
    /// Gain linéaire.
    pub gain: f64,
    #[serde(default)]
    pub fade_in: f64,
    #[serde(default)]
    pub fade_out: f64,
}

/// Arguments d'entrée (`-ss … -t … -i fichier` par son, à partir de l'entrée
/// `first`) et graphe de filtres qui produit `[aout]` : chaque son au format
/// commun, au volume, avec ses fondus, décalé à son instant, puis mélangés
/// (sans normaliser) et prolongés de silence (l'export s'arrête avec l'image).
pub fn mix_args(sounds: &[SoundInput], first: usize) -> (Vec<String>, String) {
    let mut args = Vec::new();
    let mut chains = Vec::new();
    for (i, s) in sounds.iter().enumerate() {
        args.extend(["-ss".into(), format!("{:.6}", s.offset.max(0.0)), "-t".into(), format!("{:.6}", s.length.max(0.0)), "-i".into()]);
        args.push(s.path.to_string_lossy().into_owned());
        let mut f = format!("[{}:a:0]aformat=sample_rates={RATE}:channel_layouts=stereo,volume={:.6}", first + i, s.gain.max(0.0));
        if s.fade_in > 0.0 {
            f += &format!(",afade=t=in:st=0:d={:.6}", s.fade_in.min(s.length));
        }
        if s.fade_out > 0.0 {
            let d = s.fade_out.min(s.length);
            f += &format!(",afade=t=out:st={:.6}:d={d:.6}", (s.length - d).max(0.0));
        }
        let ms = (s.at.max(0.0) * 1000.0).round() as u64;
        if ms > 0 {
            f += &format!(",adelay={ms}|{ms}");
        }
        chains.push(format!("{f}[a{i}]"));
    }
    let labels: String = (0..sounds.len()).map(|i| format!("[a{i}]")).collect();
    let mix = if sounds.len() == 1 {
        "[a0]apad[aout]".to_string()
    } else {
        format!("{labels}amix=inputs={}:duration=longest:normalize=0,apad[aout]", sounds.len())
    };
    chains.push(mix);
    (args, chains.join(";"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mixes_with_volume_fades_and_delay() {
        let s = |p: &str, at: f64| SoundInput { path: PathBuf::from(p), offset: 1.5, at, length: 10.0, gain: 0.5, fade_in: 2.0, fade_out: 20.0 };
        let (args, graph) = mix_args(&[s("a.mp4", 0.0), s("b.mp3", 2.25)], 1);
        assert_eq!(args[..5], ["-ss", "1.500000", "-t", "10.000000", "-i"]);
        assert_eq!(args[5], "a.mp4");
        assert!(graph.starts_with("[1:a:0]aformat=sample_rates=48000:channel_layouts=stereo,volume=0.500000,afade=t=in:st=0:d=2.000000,afade=t=out:st=0.000000:d=10.000000[a0];"));
        assert!(graph.contains("[2:a:0]") && graph.contains("adelay=2250|2250[a1]"));
        assert!(graph.ends_with("[a0][a1]amix=inputs=2:duration=longest:normalize=0,apad[aout]"));
        let (_, one) = mix_args(&[s("a.mp4", 0.0)], 1);
        assert!(one.ends_with("[a0]apad[aout]"));
    }
}
