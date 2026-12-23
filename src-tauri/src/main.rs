// On Windows, AETHER is a window of its own. Without this line Windows opens a
// terminal beside it, and closing that terminal closes AETHER as well. Debug
// builds keep the terminal for their messages.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    aether_core::run();
}
