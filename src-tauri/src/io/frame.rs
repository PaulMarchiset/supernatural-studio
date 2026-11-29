//! Format binaire d'échange de pixels entre Rust et le front.
//!
//! ```text
//! [0..4)   magic "CFX1"
//! [4..8)   u32 LE : longueur N de l'en-tête JSON
//! [8..8+N) en-tête JSON (FrameHeader)
//! padding  zéros jusqu'à un multiple de 8
//! [..]     pixels, RGBA entrelacé, little-endian
//! ```
//!
//! Le même format sert dans les deux sens (réponses binaires et corps de
//! requête bruts), ce qui évite de passer des mégaoctets en JSON.

use serde::{Deserialize, Serialize};

pub const MAGIC: &[u8; 4] = b"CFX1";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DType {
    U8,
    U16,
    F16,
    F32,
}

impl DType {
    pub fn bytes(self) -> usize {
        match self {
            DType::U8 => 1,
            DType::U16 | DType::F16 => 2,
            DType::F32 => 4,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ColorSpace {
    /// Lumière linéaire, primaires sRGB/Rec.709.
    Linear,
    /// Valeurs encodées avec la courbe sRGB.
    Srgb,
}

/// Disposition des pixels.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Layout {
    /// RGBA entrelacé.
    #[default]
    Rgba,
    /// Vidéo : plans Y (w×h) puis U et V (⌈w/2⌉×⌈h/2⌉), u8, plage limitée.
    /// La matrice (bt709, bt601, bt2020) est dans `meta.matrix`.
    Yuv420p,
}

/// Taille des plans de chrominance d'une trame 4:2:0.
pub fn chroma_size(w: u32, h: u32) -> (u32, u32) {
    (w.div_ceil(2), h.div_ceil(2))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameHeader {
    pub width: u32,
    pub height: u32,
    /// 4 (RGBA) ; ignoré pour `Layout::Yuv420p`.
    pub channels: u32,
    pub dtype: DType,
    pub color_space: ColorSpace,
    #[serde(default)]
    pub layout: Layout,
    /// Données libres propres à la commande (taille pleine résolution, index de trame...).
    #[serde(default)]
    pub meta: serde_json::Value,
}

impl FrameHeader {
    pub fn new(width: u32, height: u32, dtype: DType, color_space: ColorSpace) -> Self {
        Self { width, height, channels: 4, dtype, color_space, layout: Layout::Rgba, meta: serde_json::Value::Null }
    }

    /// Trame vidéo 4:2:0 u8 (encodée, convertie en RGB par le GPU).
    pub fn yuv420p(width: u32, height: u32) -> Self {
        Self { layout: Layout::Yuv420p, ..Self::new(width, height, DType::U8, ColorSpace::Srgb) }
    }

    pub fn with_meta(mut self, meta: serde_json::Value) -> Self {
        self.meta = meta;
        self
    }

    pub fn data_len(&self) -> usize {
        match self.layout {
            Layout::Rgba => self.width as usize * self.height as usize * self.channels as usize * self.dtype.bytes(),
            Layout::Yuv420p => {
                let (cw, ch) = chroma_size(self.width, self.height);
                (self.width as usize * self.height as usize + 2 * cw as usize * ch as usize) * self.dtype.bytes()
            }
        }
    }
}

pub fn pack(header: &FrameHeader, data: &[u8]) -> Vec<u8> {
    let json = serde_json::to_vec(header).expect("en-tête sérialisable");
    let head = 8 + json.len();
    let pad = (8 - head % 8) % 8;
    let mut out = Vec::with_capacity(head + pad + data.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(&json);
    out.resize(head + pad, 0);
    out.extend_from_slice(data);
    out
}

pub fn unpack(bytes: &[u8]) -> Result<(FrameHeader, &[u8]), String> {
    if bytes.len() < 8 || &bytes[0..4] != MAGIC {
        return Err("trame binaire invalide (magic)".into());
    }
    let n = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
    if bytes.len() < 8 + n {
        return Err("trame binaire tronquée (en-tête)".into());
    }
    let header: FrameHeader =
        serde_json::from_slice(&bytes[8..8 + n]).map_err(|e| format!("en-tête invalide : {e}"))?;
    let start = 8 + n + (8 - (8 + n) % 8) % 8;
    let data = &bytes[start.min(bytes.len())..];
    if data.len() < header.data_len() {
        return Err(format!("trame tronquée : {} octets au lieu de {}", data.len(), header.data_len()));
    }
    Ok((header.clone(), &data[..header.data_len()]))
}

/// RGBA f32 → octets f16 little-endian.
pub fn f32_to_f16_bytes(src: &[f32]) -> Vec<u8> {
    use rayon::prelude::*;
    let mut out = vec![0u8; src.len() * 2];
    out.par_chunks_mut(2 * 4096).zip(src.par_chunks(4096)).for_each(|(o, s)| {
        for (i, v) in s.iter().enumerate() {
            let h = half::f16::from_f32(*v).to_bits().to_le_bytes();
            o[i * 2] = h[0];
            o[i * 2 + 1] = h[1];
        }
    });
    out
}

/// Interprète des octets selon `dtype` et les convertit en f32.
pub fn bytes_to_f32(dtype: DType, data: &[u8]) -> Vec<f32> {
    match dtype {
        DType::U8 => data.iter().map(|v| *v as f32 / 255.0).collect(),
        DType::U16 => data.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]]) as f32 / 65535.0).collect(),
        DType::F16 => data
            .chunks_exact(2)
            .map(|c| half::f16::from_bits(u16::from_le_bytes([c[0], c[1]])).to_f32())
            .collect(),
        DType::F32 => data.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip() {
        let h = FrameHeader::new(2, 1, DType::U8, ColorSpace::Srgb).with_meta(serde_json::json!({"a": 1}));
        let packed = pack(&h, &[1, 2, 3, 4, 5, 6, 7, 8]);
        let (h2, d) = unpack(&packed).unwrap();
        assert_eq!(h2.width, 2);
        assert_eq!(d, &[1, 2, 3, 4, 5, 6, 7, 8]);
        assert_eq!(h2.meta["a"], 1);
        assert_eq!(h2.layout, Layout::Rgba);
    }

    #[test]
    fn yuv420p_sizes() {
        let h = FrameHeader::yuv420p(5, 3);
        // Y 5×3 + U/V 3×2
        assert_eq!(h.data_len(), 15 + 2 * 6);
        let data: Vec<u8> = (0..27).collect();
        let packed = pack(&h, &data);
        let (h2, d) = unpack(&packed).unwrap();
        assert_eq!(h2.layout, Layout::Yuv420p);
        assert_eq!(d.len(), 27);
        let json = serde_json::to_value(&h).unwrap();
        assert_eq!(json["layout"], "yuv420p");
    }
}
