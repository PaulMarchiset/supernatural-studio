//! Tests d'intégration sur de vrais fichiers, opt-in :
//!
//! ```powershell
//! $env:CFX_TEST_RAW = "C:\...\DSC02189.ARW"; $env:CFX_TEST_VIDEO = "C:\...\clip.mp4"
//! cargo test --release --test io_smoke -- --nocapture
//! ```

use std::path::PathBuf;
use std::time::Instant;

use creative_fx_lib::io::decode::{self, DevelopParams};
use creative_fx_lib::io::export::{self, Encoders, ImageFormat, VideoCodec, VideoExportOptions};
use creative_fx_lib::io::frame::{self, ColorSpace, DType, FrameHeader};
use creative_fx_lib::io::video::VideoSessions;

fn out_dir() -> PathBuf {
    let d = std::env::temp_dir().join("creative-fx-tests");
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[test]
fn raw_decode_develop_and_png() {
    let Ok(path) = std::env::var("CFX_TEST_RAW") else { return eprintln!("CFX_TEST_RAW absent : ignoré") };
    let path = PathBuf::from(path);

    let info = creative_fx_lib::io::metadata::media_info(&path).unwrap();
    eprintln!("infos : {info:?}");
    assert!(info.camera.is_some(), "appareil non lu");

    let t = Instant::now();
    let prev = decode::embedded_preview(&path, 2048).unwrap().expect("aperçu embarqué");
    let (ph, _) = frame::unpack(&prev).unwrap();
    eprintln!("aperçu embarqué {}x{} en {:?}", ph.width, ph.height, t.elapsed());

    let t = Instant::now();
    let d = decode::decode(&path).unwrap();
    let info = d.info();
    eprintln!("dématriçage {}x{} ({:?}) en {:?}", info.full_width, info.full_height, info.camera, t.elapsed());

    let t = Instant::now();
    let packed = d.develop(&DevelopParams::default(), Some(2048));
    let (h, data) = frame::unpack(&packed).unwrap();
    eprintln!("développement aperçu {}x{} en {:?}", h.width, h.height, t.elapsed());
    assert_eq!(h.dtype, DType::F16);
    assert_eq!(h.color_space, ColorSpace::Linear);

    // Moyenne linéaire plausible (ni noire ni brûlée).
    let px = frame::bytes_to_f32(DType::F16, data);
    let mean: f32 = px.chunks(4).map(|p| (p[0] + p[1] + p[2]) / 3.0).sum::<f32>() / (px.len() / 4) as f32;
    eprintln!("moyenne linéaire {mean:.4}");
    assert!(mean > 0.005 && mean < 2.0);

    // Balance plus chaude → plus de rouge relatif.
    let warm = d.develop(&DevelopParams { temperature: 60.0, ..Default::default() }, Some(2048));
    let (_, wdata) = frame::unpack(&warm).unwrap();
    let w = frame::bytes_to_f32(DType::F16, wdata);
    let ratio = |v: &[f32]| v.chunks(4).map(|p| p[0]).sum::<f32>() / v.chunks(4).map(|p| p[2]).sum::<f32>().max(1e-6);
    assert!(ratio(&w) > ratio(&px), "température sans effet");

    // Export PNG 16 bits de l'aperçu (encodé sRGB).
    let srgb: Vec<u8> = px
        .iter()
        .enumerate()
        .flat_map(|(i, v)| {
            let s = if i % 4 == 3 { *v } else if *v <= 0.0031308 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 };
            ((s.clamp(0.0, 1.0) * 65535.0).round() as u16).to_le_bytes()
        })
        .collect();
    let out = out_dir().join("raw_preview.png");
    let header = FrameHeader::new(h.width, h.height, DType::U16, ColorSpace::Srgb);
    export::write_image(&out, ImageFormat::Png, &header, &srgb, Some(300.0)).unwrap();
    eprintln!("écrit {}", out.display());
}

#[test]
fn video_decode_and_mp4() {
    let Ok(path) = std::env::var("CFX_TEST_VIDEO") else { return eprintln!("CFX_TEST_VIDEO absent : ignoré") };
    let path = PathBuf::from(path);
    let sessions = VideoSessions::default();
    let (id, info) = sessions.open(&path).unwrap();
    eprintln!("vidéo {info:?}");
    sessions.seek(id, 10, Some(640)).unwrap();
    let t = Instant::now();
    let mut frames = Vec::new();
    for _ in 0..30 {
        let f = sessions.next_frame(id, None).unwrap();
        let (h, d) = frame::unpack(&f).unwrap();
        if h.meta["eof"] == true {
            break;
        }
        frames.push((h, d.to_vec()));
    }
    eprintln!("{} trames {}x{} en {:?}", frames.len(), frames[0].0.width, frames[0].0.height, t.elapsed());
    assert_eq!(frames[0].0.meta["index"], 10);
    assert_eq!(frames[0].0.layout, frame::Layout::Yuv420p);
    // Saut côté Rust : la trame livrée est celle demandée.
    let last = frames.last().unwrap().0.meta["index"].as_u64().unwrap();
    let skipped = sessions.next_frame(id, Some(last + 5)).unwrap();
    let (sh, _) = frame::unpack(&skipped).unwrap();
    if sh.meta["eof"] != true {
        assert_eq!(sh.meta["index"], last + 5);
    }
    // L'encodeur attend du RGBA : trames grises de même taille.
    let gray = vec![128u8; (frames[0].0.width * frames[0].0.height * 4) as usize];
    let rgba = FrameHeader::new(frames[0].0.width, frames[0].0.height, DType::U8, ColorSpace::Srgb);
    let frames: Vec<(FrameHeader, Vec<u8>)> = frames.iter().map(|_| (rgba.clone(), gray.clone())).collect();

    let enc = Encoders::default();
    let out = out_dir().join("video_smoke.mp4");
    let (w, h) = (frames[0].0.width, frames[0].0.height);
    let eid = enc
        .begin(VideoExportOptions {
            path: out.clone(),
            width: w,
            height: h,
            fps: info.fps,
            codec: VideoCodec::H264,
            audio: None,
        })
        .unwrap();
    for (hd, d) in &frames {
        enc.write_frame(eid, hd, d).unwrap();
    }
    let n = enc.finish(eid, false).unwrap();
    assert_eq!(n as usize, frames.len());
    let probe = creative_fx_lib::io::video::probe(&out).unwrap();
    eprintln!("écrit {} : {probe:?}", out.display());
    assert_eq!(probe.width, w);
    sessions.close(id);
}
