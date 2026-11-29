//! État partagé du backend (caches et sessions), injecté dans les commandes.

use std::path::Path;
use std::sync::{Arc, Mutex};

use crate::analysis::Analyses;
use crate::cpu::CpuRegistry;
use crate::io::decode::{self, Decoded};
use crate::io::export::Encoders;
use crate::io::video::VideoSessions;

/// Images décodées gardées en mémoire (deux : on passe d'un onglet à l'autre
/// sans redématricer ; un RAW de 24 Mpx occupe environ 300 Mo).
const DECODED_CACHE: usize = 2;

pub struct AppState {
    /// Dernières images décodées, la plus récente en dernier.
    decoded: Mutex<Vec<Arc<Decoded>>>,
    /// Sérialise les décodages pour ne jamais dématricer deux fois le même fichier.
    decode_lock: Mutex<()>,
    pub videos: VideoSessions,
    pub encoders: Encoders,
    pub cpu: CpuRegistry,
    /// Analyses vidéo en cours (annulation).
    pub analyses: Analyses,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            decoded: Mutex::new(Vec::new()),
            decode_lock: Mutex::new(()),
            videos: VideoSessions::default(),
            encoders: Encoders::default(),
            cpu: CpuRegistry::with_all_ops(),
            analyses: Analyses::default(),
        }
    }

    /// Image décodée pour `path`, depuis le cache ou en la décodant.
    pub fn decoded(&self, path: &Path) -> Result<Arc<Decoded>, String> {
        let _guard = self.decode_lock.lock().unwrap();
        {
            let mut cache = self.decoded.lock().unwrap();
            if let Some(i) = cache.iter().position(|d| d.path == path) {
                let d = cache.remove(i);
                cache.push(d.clone());
                return Ok(d);
            }
            // Libère la plus ancienne avant d'allouer la nouvelle.
            while cache.len() >= DECODED_CACHE {
                cache.remove(0);
            }
        }
        let d = Arc::new(decode::decode(path)?);
        self.decoded.lock().unwrap().push(d.clone());
        Ok(d)
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}
