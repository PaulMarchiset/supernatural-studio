// Évite une fenêtre console en release sous Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    creative_fx_lib::run()
}
