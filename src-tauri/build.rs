//! Build script : Tauri + auto-enregistrement des opérations CPU.
//!
//! Chaque fichier `src/cpu/ops/<nom>.rs` doit exposer
//! `pub fn register(registry: &mut crate::cpu::CpuRegistry)`.
//! Le script génère `$OUT_DIR/cpu_ops.rs` qui déclare un module par fichier et
//! appelle tous les `register`, ce qui permet d'ajouter une opération sans
//! toucher à aucun fichier existant.

use std::{env, fs, path::Path};

fn main() {
    // L'icône de l'exécutable (barre des tâches Windows) est intégrée ici par
    // tauri-build : relancer ce script quand les icônes changent.
    println!("cargo:rerun-if-changed=icons");
    // Nom de la cible : io/ffmpeg.rs cherche `ffmpeg-<cible>` (binaires embarqués).
    println!("cargo:rustc-env=CFX_TARGET_TRIPLE={}", env::var("TARGET").unwrap_or_default());
    generate_cpu_ops();
    tauri_build::build()
}

fn generate_cpu_ops() {
    let ops_dir = Path::new(&env::var("CARGO_MANIFEST_DIR").unwrap()).join("src/cpu/ops");
    println!("cargo:rerun-if-changed={}", ops_dir.display());

    let mut names: Vec<(String, String)> = Vec::new();
    if let Ok(entries) = fs::read_dir(&ops_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("rs") {
                continue;
            }
            println!("cargo:rerun-if-changed={}", path.display());
            let stem = path.file_stem().unwrap().to_string_lossy().to_string();
            let ident: String = stem
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '_' })
                .collect();
            names.push((ident, path.to_string_lossy().replace('\\', "/")));
        }
    }
    names.sort();

    let mut out = String::from("// Fichier généré par build.rs — ne pas éditer.\n");
    for (ident, path) in &names {
        out.push_str(&format!("#[path = \"{path}\"]\npub mod op_{ident};\n"));
    }
    out.push_str("\npub fn register_all(registry: &mut crate::cpu::CpuRegistry) {\n");
    for (ident, _) in &names {
        out.push_str(&format!("    op_{ident}::register(registry);\n"));
    }
    out.push_str("    let _ = registry;\n}\n");

    let dest = Path::new(&env::var("OUT_DIR").unwrap()).join("cpu_ops.rs");
    fs::write(dest, out).unwrap();
}
