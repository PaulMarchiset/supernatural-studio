//! Opération CPU de référence : seuil de luminance (noir / blanc).
//! Sert d'exemple au contrat et est utilisée par l'effet de démo `_cpu-demo`
//! (visible uniquement en mode dev).

use crate::cpu::{CpuImage, CpuOp, CpuRegistry};

pub fn register(registry: &mut CpuRegistry) {
    registry.register(Threshold);
}

struct Threshold;

impl CpuOp for Threshold {
    fn id(&self) -> &'static str {
        "example.threshold"
    }

    fn description(&self) -> &'static str {
        "Seuil de luminance linéaire (args : { threshold: f32 })"
    }

    fn run(&self, mut img: CpuImage, args: &serde_json::Value) -> Result<CpuImage, String> {
        let t = args["threshold"].as_f64().unwrap_or(0.18) as f32;
        for px in img.data.chunks_exact_mut(4) {
            let y = 0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2];
            let v = if y >= t { 1.0 } else { 0.0 };
            px[0] = v;
            px[1] = v;
            px[2] = v;
        }
        Ok(img)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thresholds_through_registry() {
        let reg = CpuRegistry::with_all_ops();
        let mut img = CpuImage::new(2, 1);
        img.data = vec![0.1, 0.1, 0.1, 1.0, 0.5, 0.5, 0.5, 1.0];
        let out = reg.run("example.threshold", img, &serde_json::json!({ "threshold": 0.2 })).unwrap();
        assert_eq!(out.pixel(0, 0)[0], 0.0);
        assert_eq!(out.pixel(1, 0)[0], 1.0);
    }
}
