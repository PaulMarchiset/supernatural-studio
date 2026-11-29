//! Tramage par diffusion d'erreur (effet `dither`) : Floyd–Steinberg,
//! Atkinson, Jarvis–Judice–Ninke, Stucki, avec parcours en serpentin.
//!
//! L'entrée est déjà la grille de « pixels » de tramage (un texel = `size`
//! pixels image, moyenné et préparé côté GPU), en RGBA linéaire 0..1 ; la
//! sortie a la même taille. Le domaine de travail est la lumière linéaire, ou
//! sRGB encodé / OKLab si `perceptual` (même logique que `dither.frag`).
//!
//! args : {
//!   kernel: "floyd-steinberg" | "atkinson" | "jarvis" | "stucki",
//!   serpentine: bool,
//!   mode: "channels" | "palette" | "gradient",
//!   levels: u32,                         // par canal / dégradé
//!   perceptual: bool,
//!   palette: [[r, g, b]],                // linéaire (mode palette)
//!   colors: [[r, g, b]],                 // teintes du dégradé, levels valeurs (mode gradient)
//! }

use crate::cpu::{CpuImage, CpuOp, CpuRegistry};
use serde_json::Value;

pub fn register(registry: &mut CpuRegistry) {
    registry.register(ErrorDiffusion);
}

struct ErrorDiffusion;

impl CpuOp for ErrorDiffusion {
    fn id(&self) -> &'static str {
        "dither.error-diffusion"
    }

    fn description(&self) -> &'static str {
        "Diffusion d'erreur (Floyd–Steinberg, Atkinson, Jarvis, Stucki) par canal, palette OKLab ou dégradé"
    }

    fn run(&self, mut img: CpuImage, args: &Value) -> Result<CpuImage, String> {
        let s = Settings::parse(args)?;
        diffuse(&mut img, &s);
        Ok(img)
    }
}

/// (dx, dy, poids). dx est inversé sur les lignes parcourues de droite à gauche.
type Tap = (i32, i32, f32);

const FLOYD_STEINBERG: &[Tap] = &[(1, 0, 7.0 / 16.0), (-1, 1, 3.0 / 16.0), (0, 1, 5.0 / 16.0), (1, 1, 1.0 / 16.0)];

/// Ne diffuse que 6/8 de l'erreur : contraste plus fort, aplats nets.
const ATKINSON: &[Tap] = &[
    (1, 0, 1.0 / 8.0),
    (2, 0, 1.0 / 8.0),
    (-1, 1, 1.0 / 8.0),
    (0, 1, 1.0 / 8.0),
    (1, 1, 1.0 / 8.0),
    (0, 2, 1.0 / 8.0),
];

const JARVIS: &[Tap] = &[
    (1, 0, 7.0 / 48.0),
    (2, 0, 5.0 / 48.0),
    (-2, 1, 3.0 / 48.0),
    (-1, 1, 5.0 / 48.0),
    (0, 1, 7.0 / 48.0),
    (1, 1, 5.0 / 48.0),
    (2, 1, 3.0 / 48.0),
    (-2, 2, 1.0 / 48.0),
    (-1, 2, 3.0 / 48.0),
    (0, 2, 5.0 / 48.0),
    (1, 2, 3.0 / 48.0),
    (2, 2, 1.0 / 48.0),
];

const STUCKI: &[Tap] = &[
    (1, 0, 8.0 / 42.0),
    (2, 0, 4.0 / 42.0),
    (-2, 1, 2.0 / 42.0),
    (-1, 1, 4.0 / 42.0),
    (0, 1, 8.0 / 42.0),
    (1, 1, 4.0 / 42.0),
    (2, 1, 2.0 / 42.0),
    (-2, 2, 1.0 / 42.0),
    (-1, 2, 2.0 / 42.0),
    (0, 2, 4.0 / 42.0),
    (1, 2, 2.0 / 42.0),
    (2, 2, 1.0 / 42.0),
];

fn kernel(name: &str) -> Result<&'static [Tap], String> {
    match name {
        "floyd-steinberg" => Ok(FLOYD_STEINBERG),
        "atkinson" => Ok(ATKINSON),
        "jarvis" => Ok(JARVIS),
        "stucki" => Ok(STUCKI),
        other => Err(format!("noyau de diffusion inconnu : {other}")),
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Mode {
    Channels,
    Palette,
    Gradient,
}

struct Settings {
    taps: &'static [Tap],
    serpentine: bool,
    mode: Mode,
    levels: u32,
    perceptual: bool,
    palette: Vec<[f32; 3]>,
    colors: Vec<[f32; 3]>,
}

fn colors_arg(v: &Value) -> Vec<[f32; 3]> {
    v.as_array()
        .map(|list| {
            list.iter()
                .filter_map(|c| {
                    let c = c.as_array()?;
                    Some([c.first()?.as_f64()? as f32, c.get(1)?.as_f64()? as f32, c.get(2)?.as_f64()? as f32])
                })
                .collect()
        })
        .unwrap_or_default()
}

impl Settings {
    fn parse(args: &Value) -> Result<Self, String> {
        let mode = match args["mode"].as_str().unwrap_or("channels") {
            "channels" => Mode::Channels,
            "palette" => Mode::Palette,
            "gradient" => Mode::Gradient,
            other => return Err(format!("mode de couleur inconnu : {other}")),
        };
        Ok(Self {
            taps: kernel(args["kernel"].as_str().unwrap_or("floyd-steinberg"))?,
            serpentine: args["serpentine"].as_bool().unwrap_or(true),
            mode,
            levels: (args["levels"].as_u64().unwrap_or(2) as u32).clamp(2, 256),
            perceptual: args["perceptual"].as_bool().unwrap_or(false),
            palette: colors_arg(&args["palette"]),
            colors: colors_arg(&args["colors"]),
        })
    }
}

// --- Couleur (mêmes formules que src/lib/color.ts et src/shaderlib) ---------------

fn linear_to_srgb(v: f32) -> f32 {
    if v <= 0.003_130_8 {
        v.max(0.0) * 12.92
    } else {
        1.055 * v.powf(1.0 / 2.4) - 0.055
    }
}

fn srgb_to_linear(v: f32) -> f32 {
    if v <= 0.040_45 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}

fn linear_to_oklab([r, g, b]: [f32; 3]) -> [f32; 3] {
    let l = (0.412_221_46 * r + 0.536_332_55 * g + 0.051_445_995 * b).cbrt();
    let m = (0.211_903_5 * r + 0.680_699_5 * g + 0.107_396_96 * b).cbrt();
    let s = (0.088_302_46 * r + 0.281_718_85 * g + 0.629_978_7 * b).cbrt();
    [
        0.210_454_26 * l + 0.793_617_8 * m - 0.004_072_047 * s,
        1.977_998_5 * l - 2.428_592_2 * m + 0.450_593_7 * s,
        0.025_904_037 * l + 0.782_771_77 * m - 0.808_675_77 * s,
    ]
}

fn luma([r, g, b]: [f32; 3]) -> f32 {
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

fn dist2(a: [f32; 3], b: [f32; 3]) -> f32 {
    (a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)
}

fn nearest(lab: [f32; 3], palette_lab: &[[f32; 3]]) -> usize {
    let mut best = 0;
    let mut best_d = f32::INFINITY;
    for (i, p) in palette_lab.iter().enumerate() {
        let d = dist2(lab, *p);
        if d < best_d {
            best_d = d;
            best = i;
        }
    }
    best
}

// --- Diffusion -------------------------------------------------------------------

/// Parcourt la grille, quantifie chaque valeur (augmentée de l'erreur reçue) et
/// répartit l'erreur sur les voisins pas encore traités. `quant` renvoie la
/// valeur quantifiée dans le domaine et la couleur linéaire de sortie.
fn run_kernel<const C: usize>(
    width: usize,
    height: usize,
    values: &mut [[f32; C]],
    taps: &[Tap],
    serpentine: bool,
    out: &mut [[f32; 3]],
    mut quant: impl FnMut([f32; C]) -> ([f32; C], [f32; 3]),
) {
    for y in 0..height {
        let reverse = serpentine && y % 2 == 1;
        for i in 0..width {
            let x = if reverse { width - 1 - i } else { i };
            let idx = y * width + x;
            // Borne l'erreur accumulée : une palette qui ne couvre pas la
            // couleur cible ne doit pas faire diverger la diffusion.
            let mut v = values[idx];
            for c in v.iter_mut() {
                *c = c.clamp(-0.5, 1.5);
            }
            let (q, color) = quant(v);
            out[idx] = color;
            let mut err = [0.0f32; C];
            for c in 0..C {
                err[c] = v[c] - q[c];
            }
            for &(dx, dy, w) in taps {
                let dx = if reverse { -dx } else { dx };
                let nx = x as i64 + dx as i64;
                let ny = y as i64 + dy as i64;
                if nx < 0 || ny < 0 || nx >= width as i64 || ny >= height as i64 {
                    continue;
                }
                let n = &mut values[ny as usize * width + nx as usize];
                for c in 0..C {
                    n[c] += err[c] * w;
                }
            }
        }
    }
}

fn diffuse(img: &mut CpuImage, s: &Settings) {
    let (w, h) = (img.width as usize, img.height as usize);
    let n = w * h;
    let lin: Vec<[f32; 3]> = img
        .data
        .chunks_exact(4)
        .map(|p| [p[0].clamp(0.0, 1.0), p[1].clamp(0.0, 1.0), p[2].clamp(0.0, 1.0)])
        .collect();
    let mut out = vec![[0.0f32; 3]; n];
    let steps = (s.levels - 1) as f32;
    let perceptual = s.perceptual;

    match s.mode {
        Mode::Channels => {
            let enc = |v: f32| if perceptual { linear_to_srgb(v) } else { v };
            let dec = |v: f32| if perceptual { srgb_to_linear(v) } else { v };
            let mut values: Vec<[f32; 3]> = lin.iter().map(|c| [enc(c[0]), enc(c[1]), enc(c[2])]).collect();
            run_kernel(w, h, &mut values, s.taps, s.serpentine, &mut out, |v| {
                let q = v.map(|c| (c.clamp(0.0, 1.0) * steps).round() / steps);
                (q, q.map(dec))
            });
        }
        Mode::Gradient => {
            let tone = |c: [f32; 3]| if perceptual { linear_to_oklab(c)[0] } else { luma(c) };
            let colors = &s.colors;
            let mut values: Vec<[f32; 1]> = lin.iter().map(|c| [tone(*c)]).collect();
            run_kernel(w, h, &mut values, s.taps, s.serpentine, &mut out, |v| {
                let k = (v[0].clamp(0.0, 1.0) * steps).round();
                let q = k / steps;
                let color = if colors.is_empty() { [q; 3] } else { colors[(k as usize).min(colors.len() - 1)] };
                ([q], color)
            });
        }
        Mode::Palette => {
            if s.palette.is_empty() {
                return;
            }
            let pal = &s.palette;
            let pal_lab: Vec<[f32; 3]> = pal.iter().map(|c| linear_to_oklab(*c)).collect();
            if perceptual {
                // Erreur diffusée en OKLab.
                let mut values: Vec<[f32; 3]> = lin.iter().map(|c| linear_to_oklab(*c)).collect();
                run_kernel(w, h, &mut values, s.taps, s.serpentine, &mut out, |v| {
                    let k = nearest(v, &pal_lab);
                    (pal_lab[k], pal[k])
                });
            } else {
                // Erreur diffusée en lumière linéaire, choix au plus proche en OKLab.
                let mut values = lin.clone();
                run_kernel(w, h, &mut values, s.taps, s.serpentine, &mut out, |v| {
                    let k = nearest(linear_to_oklab(v.map(|c| c.clamp(0.0, 1.0))), &pal_lab);
                    (pal[k], pal[k])
                });
            }
        }
    }

    for (px, c) in img.data.chunks_exact_mut(4).zip(out) {
        px[0] = c[0];
        px[1] = c[1];
        px[2] = c[2];
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn gray(w: u32, h: u32, v: f32) -> CpuImage {
        let mut img = CpuImage::new(w, h);
        for px in img.data.chunks_exact_mut(4) {
            px.copy_from_slice(&[v, v, v, 1.0]);
        }
        img
    }

    fn run(img: CpuImage, args: Value) -> CpuImage {
        CpuRegistry::with_all_ops().run("dither.error-diffusion", img, &args).unwrap()
    }

    fn mean_red(img: &CpuImage) -> f32 {
        img.data.chunks_exact(4).map(|p| p[0]).sum::<f32>() / (img.width * img.height) as f32
    }

    #[test]
    fn binary_output_preserves_mean_for_every_kernel() {
        for kernel in ["floyd-steinberg", "atkinson", "jarvis", "stucki"] {
            for serpentine in [false, true] {
                let out = run(gray(64, 64, 0.25), json!({ "kernel": kernel, "serpentine": serpentine, "mode": "channels", "levels": 2 }));
                assert!(out.data.chunks_exact(4).all(|p| (p[0] == 0.0 || p[0] == 1.0) && p[3] == 1.0), "{kernel}");
                // Atkinson perd 1/4 de l'erreur : moyenne moins fidèle.
                let tol = if kernel == "atkinson" { 0.08 } else { 0.02 };
                assert!((mean_red(&out) - 0.25).abs() < tol, "{kernel} serpentin={serpentine} : {}", mean_red(&out));
            }
        }
    }

    #[test]
    fn perceptual_dithers_in_srgb() {
        // Linéaire 0,214 = sRGB 0,5 → la moitié des pixels allumés.
        let out = run(gray(64, 64, srgb_to_linear(0.5)), json!({ "kernel": "floyd-steinberg", "mode": "channels", "levels": 2, "perceptual": true }));
        assert!((mean_red(&out) - 0.5).abs() < 0.02, "{}", mean_red(&out));
    }

    #[test]
    fn levels_quantize_per_channel() {
        let out = run(gray(16, 16, 0.4), json!({ "kernel": "stucki", "mode": "channels", "levels": 3 }));
        assert!(out.data.chunks_exact(4).all(|p| [0.0, 0.5, 1.0].contains(&p[0])));
    }

    #[test]
    fn palette_outputs_only_palette_colors() {
        let palette = [[0.0, 0.0, 0.0], [1.0, 1.0, 1.0], [0.8, 0.05, 0.02]];
        let mut img = CpuImage::new(32, 32);
        for (i, px) in img.data.chunks_exact_mut(4).enumerate() {
            let t = i as f32 / 1024.0;
            px.copy_from_slice(&[t, 0.3 * t, 0.9 - 0.5 * t, 1.0]);
        }
        for perceptual in [false, true] {
            let out = run(img.clone(), json!({ "mode": "palette", "palette": palette, "perceptual": perceptual }));
            assert!(out.data.chunks_exact(4).all(|p| palette.iter().any(|c| c[0] == p[0] && c[1] == p[1] && c[2] == p[2])));
        }
    }

    #[test]
    fn gradient_maps_tone_to_level_colors() {
        let colors = [[0.0, 0.0, 0.2], [1.0, 0.9, 0.1]];
        let out = run(gray(32, 32, 0.5), json!({ "mode": "gradient", "levels": 2, "colors": colors }));
        let high = out.data.chunks_exact(4).filter(|p| p[0] == 1.0 && p[1] == 0.9).count();
        let low = out.data.chunks_exact(4).filter(|p| p[0] == 0.0 && p[2] == 0.2).count();
        assert_eq!(high + low, 32 * 32);
        assert!((high as f32 / 1024.0 - 0.5).abs() < 0.02);
    }

    #[test]
    fn rejects_unknown_kernel_and_mode() {
        let img = gray(1, 1, 0.3);
        let reg = CpuRegistry::with_all_ops();
        assert!(reg.run("dither.error-diffusion", img.clone(), &json!({ "kernel": "nope" })).is_err());
        assert!(reg.run("dither.error-diffusion", img, &json!({ "mode": "nope" })).is_err());
    }
}
