//! Web pages inside the window, on Linux.
//!
//! GTK stacks a second web view below the app instead of placing it where
//! it belongs. So the app moves into a `GtkOverlay` with its first page, and
//! every page floats above it at the position the browser view asks for.

use gtk::prelude::*;

/// Position and size in the window, in logical pixels.
#[derive(Debug, Clone, Copy)]
pub struct Place {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Put a page at its place, now and whenever the place changes.
pub fn place(page: &tauri::Webview, at: Place) -> tauri::Result<()> {
    page.with_webview(move |platform| {
        let page: gtk::Widget = platform.inner().upcast();
        if let Some(stack) = page.parent().and_then(|p| p.downcast::<gtk::Box>().ok()) {
            if let Some(overlay) = overlay_in(&stack, &page) {
                stack.remove(&page);
                overlay.add_overlay(&page);
            }
        }
        page.set_halign(gtk::Align::Start);
        page.set_valign(gtk::Align::Start);
        page.set_margin_start(at.x.round().max(0.0) as i32);
        page.set_margin_top(at.y.round().max(0.0) as i32);
        page.set_size_request(
            at.width.round().max(1.0) as i32,
            at.height.round().max(1.0) as i32,
        );
    })
}

/// The overlay around the app; made when the first page needs it.
fn overlay_in(stack: &gtk::Box, page: &gtk::Widget) -> Option<gtk::Overlay> {
    let children = stack.children();
    if let Some(overlay) = children
        .iter()
        .find_map(|c| c.clone().downcast::<gtk::Overlay>().ok())
    {
        return Some(overlay);
    }
    // Next to the app there can be a menu bar, which stays where it is.
    let app = children
        .into_iter()
        .find(|c| c != page && c.type_() == page.type_())?;
    let overlay = gtk::Overlay::new();
    stack.remove(&app);
    overlay.add(&app);
    stack.pack_start(&overlay, true, true, 0);
    overlay.show();
    Some(overlay)
}
