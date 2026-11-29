//! Profils ICC v2 minimaux pour les exports : sRGB (courbe sRGB) et sRGB
//! linéaire (même primaires, courbe identité, pour les TIFF flottants).
//! Construits ici plutôt qu'embarqués : pas de fichier tiers à redistribuer.

/// s15Fixed16 big-endian.
fn s15f16(v: f64) -> [u8; 4] {
    ((v * 65536.0).round() as i32).to_be_bytes()
}

fn xyz_tag(x: f64, y: f64, z: f64) -> Vec<u8> {
    let mut t = b"XYZ \0\0\0\0".to_vec();
    for v in [x, y, z] {
        t.extend_from_slice(&s15f16(v));
    }
    t
}

fn curve_tag(linear: bool) -> Vec<u8> {
    let mut t = b"curv\0\0\0\0".to_vec();
    if linear {
        t.extend_from_slice(&0u32.to_be_bytes()); // 0 point = identité
        return t;
    }
    const N: u32 = 1024;
    t.extend_from_slice(&N.to_be_bytes());
    for i in 0..N {
        let e = i as f64 / (N - 1) as f64;
        let l = if e <= 0.04045 { e / 12.92 } else { ((e + 0.055) / 1.055).powf(2.4) };
        t.extend_from_slice(&((l * 65535.0).round() as u16).to_be_bytes());
    }
    t
}

fn desc_tag(text: &str) -> Vec<u8> {
    let mut t = b"desc\0\0\0\0".to_vec();
    t.extend_from_slice(&(text.len() as u32 + 1).to_be_bytes());
    t.extend_from_slice(text.as_bytes());
    t.push(0);
    t.extend_from_slice(&[0; 4]); // langue unicode
    t.extend_from_slice(&[0; 4]); // nombre de caractères unicode
    t.extend_from_slice(&[0; 2]); // code ScriptCode
    t.push(0); // longueur ScriptCode
    t.extend_from_slice(&[0; 67]);
    t
}

fn text_tag(text: &str) -> Vec<u8> {
    let mut t = b"text\0\0\0\0".to_vec();
    t.extend_from_slice(text.as_bytes());
    t.push(0);
    t
}

/// Profil d'affichage sRGB (IEC 61966-2-1), primaires adaptées à D50.
pub fn srgb_profile(linear: bool) -> Vec<u8> {
    let name = if linear { "sRGB linéaire (Supernatural Studio)" } else { "sRGB IEC61966-2.1 (Supernatural Studio)" };
    // Le texte ASCII du tag desc ne doit pas contenir d'accents.
    let ascii_name: String = name.chars().map(|c| if c.is_ascii() { c } else { 'e' }).collect();
    let trc = curve_tag(linear);
    let tags: Vec<([u8; 4], Vec<u8>)> = vec![
        (*b"desc", desc_tag(&ascii_name)),
        (*b"cprt", text_tag("No copyright, use freely")),
        (*b"wtpt", xyz_tag(0.9642, 1.0, 0.8249)),
        (*b"rXYZ", xyz_tag(0.4360747, 0.2225045, 0.0139322)),
        (*b"gXYZ", xyz_tag(0.3850649, 0.7168786, 0.0971045)),
        (*b"bXYZ", xyz_tag(0.1430804, 0.0606169, 0.7141733)),
        (*b"rTRC", trc.clone()),
        (*b"gTRC", trc.clone()),
        (*b"bTRC", trc),
    ];

    let table_len = 4 + tags.len() * 12;
    let mut offset = 128 + table_len;
    let mut table = (tags.len() as u32).to_be_bytes().to_vec();
    let mut data = Vec::new();
    for (sig, body) in &tags {
        let pad = (4 - offset % 4) % 4;
        data.extend(std::iter::repeat_n(0u8, pad));
        offset += pad;
        table.extend_from_slice(sig);
        table.extend_from_slice(&(offset as u32).to_be_bytes());
        table.extend_from_slice(&(body.len() as u32).to_be_bytes());
        data.extend_from_slice(body);
        offset += body.len();
    }
    let total = 128 + table.len() + data.len();
    let total_padded = total + (4 - total % 4) % 4;

    let mut h = vec![0u8; 128];
    h[0..4].copy_from_slice(&(total_padded as u32).to_be_bytes());
    h[8..12].copy_from_slice(&0x0210_0000u32.to_be_bytes());
    h[12..16].copy_from_slice(b"mntr");
    h[16..20].copy_from_slice(b"RGB ");
    h[20..24].copy_from_slice(b"XYZ ");
    for (i, v) in [2026u16, 1, 1, 0, 0, 0].iter().enumerate() {
        h[24 + i * 2..26 + i * 2].copy_from_slice(&v.to_be_bytes());
    }
    h[36..40].copy_from_slice(b"acsp");
    h[68..72].copy_from_slice(&s15f16(0.9642));
    h[72..76].copy_from_slice(&s15f16(1.0));
    h[76..80].copy_from_slice(&s15f16(0.8249));

    let mut out = h;
    out.extend_from_slice(&table);
    out.extend_from_slice(&data);
    out.resize(total_padded, 0);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_is_well_formed() {
        for linear in [false, true] {
            let p = srgb_profile(linear);
            assert_eq!(u32::from_be_bytes(p[0..4].try_into().unwrap()) as usize, p.len());
            assert_eq!(&p[36..40], b"acsp");
            let count = u32::from_be_bytes(p[128..132].try_into().unwrap()) as usize;
            assert_eq!(count, 9);
            for i in 0..count {
                let e = 132 + i * 12;
                let off = u32::from_be_bytes(p[e + 4..e + 8].try_into().unwrap()) as usize;
                let len = u32::from_be_bytes(p[e + 8..e + 12].try_into().unwrap()) as usize;
                assert_eq!(off % 4, 0, "tag non aligné");
                assert!(off + len <= p.len(), "tag hors du profil");
            }
        }
    }
}
