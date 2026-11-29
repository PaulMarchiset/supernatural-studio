//! Algorithmes CPU utilisables par les effets (ex. tramage par diffusion
//! d'erreur), exposés au front via un registre — rien n'est câblé en dur.
//!
//! Ajouter une opération = créer `src/cpu/ops/<nom>.rs` avec :
//!
//! ```ignore
//! use crate::cpu::{CpuImage, CpuOp, CpuRegistry};
//! pub fn register(registry: &mut CpuRegistry) { registry.register(MonOp); }
//! ```
//!
//! `build.rs` découvre le fichier et l'enregistre ; aucun autre fichier à modifier.

use std::collections::BTreeMap;

use serde::Serialize;

/// Image RGBA f32 en lumière linéaire, lignes de haut en bas.
#[derive(Debug, Clone)]
pub struct CpuImage {
    pub width: u32,
    pub height: u32,
    pub data: Vec<f32>,
}

impl CpuImage {
    pub fn new(width: u32, height: u32) -> Self {
        Self { width, height, data: vec![0.0; width as usize * height as usize * 4] }
    }

    pub fn pixel(&self, x: u32, y: u32) -> [f32; 4] {
        let i = (y as usize * self.width as usize + x as usize) * 4;
        [self.data[i], self.data[i + 1], self.data[i + 2], self.data[i + 3]]
    }
}

pub trait CpuOp: Send + Sync {
    /// Identifiant unique, préfixé par l'effet : `"dither.error-diffusion"`.
    fn id(&self) -> &'static str;
    /// Description courte (affichée dans les outils de debug).
    fn description(&self) -> &'static str {
        ""
    }
    /// Calcule une nouvelle image. `args` vient de l'effet (JSON libre).
    fn run(&self, input: CpuImage, args: &serde_json::Value) -> Result<CpuImage, String>;
}

#[derive(Serialize)]
pub struct CpuOpInfo {
    pub id: &'static str,
    pub description: &'static str,
}

#[derive(Default)]
pub struct CpuRegistry {
    ops: BTreeMap<&'static str, Box<dyn CpuOp>>,
}

impl CpuRegistry {
    /// Registre contenant toutes les opérations de `src/cpu/ops/`.
    pub fn with_all_ops() -> Self {
        let mut r = Self::default();
        generated::register_all(&mut r);
        r
    }

    pub fn register(&mut self, op: impl CpuOp + 'static) {
        let id = op.id();
        if self.ops.insert(id, Box::new(op)).is_some() {
            panic!("opération CPU enregistrée deux fois : {id}");
        }
    }

    pub fn list(&self) -> Vec<CpuOpInfo> {
        self.ops.values().map(|o| CpuOpInfo { id: o.id(), description: o.description() }).collect()
    }

    pub fn run(&self, id: &str, input: CpuImage, args: &serde_json::Value) -> Result<CpuImage, String> {
        let op = self.ops.get(id).ok_or_else(|| format!("opération CPU inconnue : {id}"))?;
        let out = op.run(input, args)?;
        if out.data.len() != out.width as usize * out.height as usize * 4 {
            return Err(format!("{id} a renvoyé une image de taille incohérente"));
        }
        Ok(out)
    }
}

/// Modules des opérations (accessibles au reste du backend, ex. `analysis`).
pub(crate) mod generated {
    include!(concat!(env!("OUT_DIR"), "/cpu_ops.rs"));
}
