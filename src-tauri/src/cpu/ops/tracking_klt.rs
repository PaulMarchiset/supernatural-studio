//! Suivi de points d'une image à l'autre (Lucas–Kanade pyramidal, méthode
//! « KLT » de Bouguet) pour l'analyse vidéo de l'effet `tracking` (Suivi).
//! Code pur : images en niveaux de gris f32, aucune dépendance au moteur.

use crate::cpu::CpuRegistry;

/// Aucune opération CPU ici : ce fichier ne fournit que l'algorithme.
pub fn register(_registry: &mut CpuRegistry) {}

/// Image en niveaux de gris, valeurs ~0..1, lignes de haut en bas.
#[derive(Debug, Clone)]
pub struct Gray {
    pub w: usize,
    pub h: usize,
    pub d: Vec<f32>,
}

impl Gray {
    pub fn new(w: usize, h: usize, d: Vec<f32>) -> Self {
        assert_eq!(d.len(), w * h, "taille d'image incohérente");
        Self { w, h, d }
    }

    #[inline]
    fn px(&self, x: isize, y: isize) -> f32 {
        let x = x.clamp(0, self.w as isize - 1) as usize;
        let y = y.clamp(0, self.h as isize - 1) as usize;
        self.d[y * self.w + x]
    }

    /// Échantillonnage bilinéaire (centre du pixel (0,0) en (0,0)), bords répliqués.
    #[inline]
    pub fn sample(&self, x: f32, y: f32) -> f32 {
        let (x0, y0) = (x.floor(), y.floor());
        let (fx, fy) = (x - x0, y - y0);
        let (x0, y0) = (x0 as isize, y0 as isize);
        let a = self.px(x0, y0) * (1.0 - fx) + self.px(x0 + 1, y0) * fx;
        let b = self.px(x0, y0 + 1) * (1.0 - fx) + self.px(x0 + 1, y0 + 1) * fx;
        a * (1.0 - fy) + b * fy
    }

    /// Moitié de la taille, filtre binomial 5 taps (pyramide gaussienne).
    pub fn half(&self) -> Gray {
        const K: [f32; 5] = [1.0 / 16.0, 4.0 / 16.0, 6.0 / 16.0, 4.0 / 16.0, 1.0 / 16.0];
        let (w2, h2) = (self.w.div_ceil(2).max(1), self.h.div_ceil(2).max(1));
        let mut tmp = vec![0.0f32; w2 * self.h];
        for y in 0..self.h {
            for x in 0..w2 {
                let cx = (2 * x) as isize;
                tmp[y * w2 + x] = (0..5).map(|k| K[k] * self.px(cx + k as isize - 2, y as isize)).sum();
            }
        }
        let t = Gray::new(w2, self.h, tmp);
        let mut out = vec![0.0f32; w2 * h2];
        for y in 0..h2 {
            for x in 0..w2 {
                let cy = (2 * y) as isize;
                out[y * w2 + x] = (0..5).map(|k| K[k] * t.px(x as isize, cy + k as isize - 2)).sum();
            }
        }
        Gray::new(w2, h2, out)
    }
}

/// Pyramide : niveau 0 = image, chaque niveau suivant deux fois plus petit.
pub fn pyramid(img: Gray, levels: usize) -> Vec<Gray> {
    let mut p = vec![img];
    while p.len() < levels.max(1) {
        let last = p.last().unwrap();
        if last.w < 16 || last.h < 16 {
            break;
        }
        let next = last.half();
        p.push(next);
    }
    p
}

#[derive(Debug, Clone, Copy)]
pub struct KltParams {
    /// Demi-côté de la fenêtre (px du niveau).
    pub radius: i32,
    pub iterations: usize,
    /// Plus petite valeur propre minimale (par pixel de fenêtre) : en dessous, zone sans texture.
    pub min_eigen: f32,
    /// Écart maximal aller-retour (px du niveau 0).
    pub max_fb_error: f32,
}

impl Default for KltParams {
    fn default() -> Self {
        Self { radius: 7, iterations: 12, min_eigen: 1e-5, max_fb_error: 1.0 }
    }
}

/// Suit un point de `prev` vers `next` (pyramides de même profondeur).
/// Renvoie la nouvelle position (px du niveau 0) ou None si perdu.
pub fn track_one(prev: &[Gray], next: &[Gray], p: (f32, f32), prm: &KltParams) -> Option<(f32, f32)> {
    let levels = prev.len().min(next.len());
    let mut g = (0.0f32, 0.0f32);
    for l in (0..levels).rev() {
        let s = (1u32 << l) as f32;
        let (px, py) = (p.0 / s, p.1 / s);
        let (i, j) = (&prev[l], &next[l]);
        let r = prm.radius;
        let n = ((2 * r + 1) * (2 * r + 1)) as f32;
        // Matrice de structure sur la fenêtre de l'image précédente.
        let (mut gxx, mut gxy, mut gyy) = (0.0f32, 0.0f32, 0.0f32);
        let mut win: Vec<(f32, f32, f32, f32, f32)> = Vec::with_capacity(n as usize);
        for dy in -r..=r {
            for dx in -r..=r {
                let (x, y) = (px + dx as f32, py + dy as f32);
                let ix = 0.5 * (i.sample(x + 1.0, y) - i.sample(x - 1.0, y));
                let iy = 0.5 * (i.sample(x, y + 1.0) - i.sample(x, y - 1.0));
                gxx += ix * ix;
                gxy += ix * iy;
                gyy += iy * iy;
                win.push((x, y, i.sample(x, y), ix, iy));
            }
        }
        let det = gxx * gyy - gxy * gxy;
        let half_tr = 0.5 * (gxx + gyy);
        let min_eig = half_tr - (0.25 * (gxx - gyy).powi(2) + gxy * gxy).sqrt();
        if min_eig / n < prm.min_eigen || det.abs() < 1e-12 {
            return None;
        }
        let mut v = (0.0f32, 0.0f32);
        for _ in 0..prm.iterations {
            let (mut bx, mut by) = (0.0f32, 0.0f32);
            for &(x, y, iv, ix, iy) in &win {
                let diff = iv - j.sample(x + g.0 + v.0, y + g.1 + v.1);
                bx += diff * ix;
                by += diff * iy;
            }
            let ex = (gyy * bx - gxy * by) / det;
            let ey = (gxx * by - gxy * bx) / det;
            v.0 += ex;
            v.1 += ey;
            if ex * ex + ey * ey < 1e-4 {
                break;
            }
        }
        g = if l > 0 { (2.0 * (g.0 + v.0), 2.0 * (g.1 + v.1)) } else { (g.0 + v.0, g.1 + v.1) };
        if !g.0.is_finite() || !g.1.is_finite() {
            return None;
        }
    }
    let q = (p.0 + g.0, p.1 + g.1);
    let m = prm.radius as f32;
    let (w, h) = (prev[0].w as f32, prev[0].h as f32);
    if q.0 < m || q.1 < m || q.0 > w - 1.0 - m || q.1 > h - 1.0 - m {
        return None;
    }
    Some(q)
}

/// Suit des points avec contrôle aller-retour : un point n'est gardé que si
/// le suivi inverse revient à moins de `max_fb_error` px de son départ.
pub fn track_points(prev: &[Gray], next: &[Gray], pts: &[(f32, f32)], prm: &KltParams) -> Vec<Option<(f32, f32)>> {
    use rayon::prelude::*;
    pts.par_iter()
        .map(|&p| {
            let q = track_one(prev, next, p, prm)?;
            let back = track_one(next, prev, q, prm)?;
            let e = (back.0 - p.0).hypot(back.1 - p.1);
            (e <= prm.max_fb_error).then_some(q)
        })
        .collect()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Texture lisse et riche (somme de sinusoïdes + taches) décalée de (ox, oy).
    pub(crate) fn texture(w: usize, h: usize, ox: f32, oy: f32) -> Gray {
        let mut d = vec![0.0f32; w * h];
        for y in 0..h {
            for x in 0..w {
                let (fx, fy) = (x as f32 - ox, y as f32 - oy);
                let mut v = 0.5
                    + 0.15 * (fx * 0.21 + fy * 0.07).sin()
                    + 0.12 * (fy * 0.17 - fx * 0.05).cos()
                    + 0.08 * (fx * 0.43).sin() * (fy * 0.39).cos();
                for (bx, by) in [(40.0, 30.0), (90.0, 70.0), (150.0, 40.0), (60.0, 100.0), (130.0, 110.0)] {
                    let d2 = (fx - bx).powi(2) + (fy - by).powi(2);
                    v += 0.3 * (-d2 / 18.0).exp();
                }
                d[y * w + x] = v;
            }
        }
        Gray::new(w, h, d)
    }

    #[test]
    fn half_size_and_mean() {
        let g = Gray::new(5, 3, vec![0.5; 15]);
        let h = g.half();
        assert_eq!((h.w, h.h), (3, 2));
        assert!(h.d.iter().all(|v| (v - 0.5).abs() < 1e-6));
        assert_eq!(pyramid(texture(200, 150, 0.0, 0.0), 3).len(), 3);
    }

    #[test]
    fn tracks_small_subpixel_shift() {
        let a = pyramid(texture(200, 150, 0.0, 0.0), 3);
        let b = pyramid(texture(200, 150, 2.3, -1.6), 3);
        for p in [(40.0, 30.0), (90.0, 70.0), (130.0, 110.0)] {
            let q = track_one(&a, &b, p, &KltParams::default()).expect("perdu");
            assert!((q.0 - p.0 - 2.3).abs() < 0.1 && (q.1 - p.1 + 1.6).abs() < 0.1, "{p:?} → {q:?}");
        }
    }

    #[test]
    fn pyramid_handles_large_motion() {
        let a = pyramid(texture(240, 180, 0.0, 0.0), 4);
        let b = pyramid(texture(240, 180, 11.0, 7.5), 4);
        let q = track_one(&a, &b, (90.0, 70.0), &KltParams::default()).expect("perdu");
        assert!((q.0 - 101.0).abs() < 0.3 && (q.1 - 77.5).abs() < 0.3, "{q:?}");
    }

    #[test]
    fn flat_area_is_lost() {
        let flat = pyramid(Gray::new(100, 100, vec![0.4; 10_000]), 3);
        assert!(track_one(&flat, &flat, (50.0, 50.0), &KltParams::default()).is_none());
    }

    #[test]
    fn leaving_the_frame_is_lost() {
        let a = pyramid(texture(200, 150, 0.0, 0.0), 3);
        let b = pyramid(texture(200, 150, 0.0, 0.0), 3);
        assert!(track_one(&a, &b, (2.0, 2.0), &KltParams::default()).is_none());
    }

    #[test]
    fn forward_backward_filter_keeps_good_points() {
        let a = pyramid(texture(200, 150, 0.0, 0.0), 3);
        let b = pyramid(texture(200, 150, 1.5, 1.0), 3);
        let out = track_points(&a, &b, &[(40.0, 30.0), (150.0, 40.0)], &KltParams::default());
        assert!(out.iter().all(|q| q.is_some()));
    }
}
