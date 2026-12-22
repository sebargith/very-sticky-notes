// Sin ventana de consola en Windows, salvo con `tauri dev`.
#![cfg_attr(not(dev), windows_subsystem = "windows")]

fn main() {
    very_sticky_notes_lib::run()
}
