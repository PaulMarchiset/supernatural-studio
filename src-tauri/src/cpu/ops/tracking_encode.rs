//! Sortie commune des opérations de l'effet `tracking` (Suivi), photo
//! (`tracking.features`) comme vidéo (`tracking.tracks`) : une texture
//! `max_points × 4` lue par le shader avec `texelFetch`. Toutes les valeurs
//! sont des entiers < 2048 ou des fractions, donc exactes en RGBA16F.
//!
//! - ligne 0, colonne i : x, y du point en px de l'image pleine résolution,
//!   `(x / 256, x % 256, y / 256, y % 256)` ;
//! - ligne 1 : `(force 0..1, id % 2048, (id / 2048) % 2048, 1)` — alpha 0 = vide ;
//! - ligne 2 : `(âge, reste à vivre, âge du plan, 0)` en images, plafonnés à
//!   `AGE_MAX` (= toujours visible, cas d'une photo) ;
//! - ligne 3, colonne k < `MAX_ARCS` : arc k, `(i, j, courbure, 1)` entre les
//!   colonnes i et j, rangé par priorité (`max(i, j)` croissant).
//!
//! Les colonnes sont rangées par priorité d'affichage : le shader garde les N
//! premières (réglage « Points »), le seuil élimine les plus faibles.

use crate::cpu::{CpuImage, CpuRegistry};

/// Pas d'opération ici : code partagé.
pub fn register(_registry: &mut CpuRegistry) {}

pub const ROWS: u32 = 4;
pub const MAX_ARCS: usize = 64;
pub const AGE_MAX: u32 = 2047;
/// Nombre de groupes d'arcs (éventails ou chaînes).
const GROUPS: u32 = 16;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OutPoint {
    pub id: u32,
    /// Position en px de l'image pleine résolution.
    pub x: u32,
    pub y: u32,
    pub strength: f32,
    pub age: u32,
    pub remaining: u32,
    pub shot_age: u32,
}

/// Arc entre deux colonnes, courbure signée = flèche / corde.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Arc {
    pub a: usize,
    pub b: usize,
    pub bend: f32,
}

/// Hachage entier (pcg) → u32.
pub fn hash(v: u32) -> u32 {
    let s = v.wrapping_mul(747_796_405).wrapping_add(2_891_336_453);
    let w = ((s >> ((s >> 28) + 4)) ^ s).wrapping_mul(277_803_737);
    (w >> 22) ^ w
}

fn h2(a: u32, b: u32) -> u32 {
    hash(a ^ hash(b.wrapping_add(0x9E37_79B9)))
}

/// Arcs entre les points (rangés par priorité). Chaque point appartient à un
/// groupe fixé par son identifiant : un groupe est un éventail (le membre le
/// plus prioritaire relié à tous les autres) ou une chaîne (membres reliés à
/// la suite, de haut en bas). Un point qui naît ou meurt ne modifie que son
/// groupe : les autres arcs restent en place d'une image à l'autre.
pub fn arc_topology(points: &[OutPoint], seed: u32) -> Vec<Arc> {
    let mut groups: Vec<Vec<usize>> = vec![Vec::new(); GROUPS as usize];
    for (i, p) in points.iter().enumerate() {
        groups[(h2(p.id, seed) % GROUPS) as usize].push(i);
    }
    let mut arcs = Vec::new();
    for (g, members) in groups.iter().enumerate() {
        if members.len() < 2 {
            continue;
        }
        let bend = |a: usize, b: usize| {
            let (ia, ib) = (points[a].id.min(points[b].id), points[a].id.max(points[b].id));
            let r = h2(h2(ia, ib), seed);
            let mag = 0.15 + 0.3 * (r & 0xFFFF) as f32 / 65_535.0;
            if r & 0x1_0000 != 0 { mag } else { -mag }
        };
        // Les membres sont déjà dans l'ordre de priorité (indices croissants).
        if h2(g as u32 + 0x51ED, seed) & 1 == 0 {
            let hub = members[0];
            for &m in &members[1..] {
                arcs.push(Arc { a: hub, b: m, bend: bend(hub, m) });
            }
        } else {
            let mut chain = members.clone();
            chain.sort_by_key(|&i| (points[i].y, points[i].x, points[i].id));
            for w in chain.windows(2) {
                arcs.push(Arc { a: w[0], b: w[1], bend: bend(w[0], w[1]) });
            }
        }
    }
    arcs.sort_by_key(|a| (a.a.max(a.b), a.a.min(a.b)));
    arcs.truncate(MAX_ARCS);
    arcs
}

/// Code un entier (< 65 536) en deux valeurs exactes en demi-flottant.
pub fn split(v: u32) -> (f32, f32) {
    let v = v.min(65_535);
    ((v / 256) as f32, (v % 256) as f32)
}

/// Texture de sortie (`max_points × ROWS`). `points` est rangé par priorité.
pub fn encode_points(points: &[OutPoint], max_points: usize, seed: u32) -> CpuImage {
    let n = points.len().min(max_points);
    let points = &points[..n];
    let w = max_points.max(MAX_ARCS);
    let mut out = CpuImage::new(w as u32, ROWS);
    let row = |r: usize, i: usize| (r * w + i) * 4;
    for (i, p) in points.iter().enumerate() {
        let (xh, xl) = split(p.x);
        let (yh, yl) = split(p.y);
        out.data[row(0, i)..row(0, i) + 4].copy_from_slice(&[xh, xl, yh, yl]);
        let id = p.id % (2048 * 2048);
        out.data[row(1, i)..row(1, i) + 4].copy_from_slice(&[p.strength.clamp(0.0, 1.0), (id % 2048) as f32, (id / 2048) as f32, 1.0]);
        let c = |v: u32| v.min(AGE_MAX) as f32;
        out.data[row(2, i)..row(2, i) + 4].copy_from_slice(&[c(p.age), c(p.remaining), c(p.shot_age), 0.0]);
    }
    for (k, a) in arc_topology(points, seed).iter().enumerate() {
        out.data[row(3, k)..row(3, k) + 4].copy_from_slice(&[a.a as f32, a.b as f32, a.bend, 1.0]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pt(id: u32, x: u32, y: u32) -> OutPoint {
        OutPoint { id, x, y, strength: 0.5, age: 3, remaining: 9, shot_age: 12 }
    }

    #[test]
    fn split_is_exact_in_half_float() {
        for v in [0u32, 1, 255, 256, 985, 4095, 6123, 12_345, 65_535] {
            let (hi, lo) = split(v);
            let hi16 = half::f16::from_f32(hi).to_f32();
            let lo16 = half::f16::from_f32(lo).to_f32();
            assert_eq!((hi16 * 256.0 + lo16) as u32, v);
        }
    }

    #[test]
    fn layout_of_the_texture() {
        let pts = [pt(5000, 985, 3649), pt(7, 10, 20)];
        let img = encode_points(&pts, 256, 1);
        assert_eq!((img.width, img.height), (256, ROWS));
        assert_eq!(img.pixel(0, 0), [3.0, 985.0 - 768.0, 14.0, 3649.0 - 3584.0]);
        assert_eq!(img.pixel(0, 1), [0.5, (5000 % 2048) as f32, 2.0, 1.0]);
        assert_eq!(img.pixel(0, 2), [3.0, 9.0, 12.0, 0.0]);
        assert_eq!(img.pixel(2, 1)[3], 0.0);
        // Toutes les valeurs restent exactes en f16.
        for v in &img.data {
            assert_eq!(half::f16::from_f32(*v).to_f32(), *v, "{v}");
        }
    }

    #[test]
    fn arcs_are_valid_sorted_and_bounded() {
        let pts: Vec<OutPoint> = (0..200).map(|i| pt(i * 3 + 1, (i * 37) % 1000, (i * 91) % 1500)).collect();
        let arcs = arc_topology(&pts, 4);
        assert_eq!(arcs.len(), MAX_ARCS);
        assert!(arcs.windows(2).all(|w| w[0].a.max(w[0].b) <= w[1].a.max(w[1].b)));
        for a in &arcs {
            assert!(a.a != a.b && a.a < pts.len() && a.b < pts.len());
            assert!((0.15..=0.45).contains(&a.bend.abs()));
        }
    }

    #[test]
    fn arcs_follow_ids_when_others_die() {
        // Même ensemble moins un point : les arcs qui ne le touchent pas sont inchangés (par identifiants).
        let pts: Vec<OutPoint> = (0..60).map(|i| pt(i, i * 10, (i * 7) % 300)).collect();
        let ids = |p: &[OutPoint], a: &[Arc]| -> Vec<(u32, u32)> { a.iter().map(|x| (p[x.a].id, p[x.b].id)).collect() };
        let before = ids(&pts, &arc_topology(&pts, 9));
        let dead = 17u32;
        let fewer: Vec<OutPoint> = pts.iter().copied().filter(|p| p.id != dead).collect();
        let after = ids(&fewer, &arc_topology(&fewer, 9));
        let gone = h2(dead, 9) % GROUPS;
        for (a, b) in &before {
            if h2(*a, 9) % GROUPS != gone {
                assert!(after.contains(&(*a, *b)), "arc {a}–{b} perdu");
            }
        }
    }

    #[test]
    fn seed_changes_the_arcs() {
        let pts: Vec<OutPoint> = (0..40).map(|i| pt(i, i * 10, i * 5)).collect();
        assert_ne!(arc_topology(&pts, 1), arc_topology(&pts, 2));
        assert_eq!(arc_topology(&pts, 1), arc_topology(&pts, 1));
    }
}
