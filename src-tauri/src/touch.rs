//! Touchscreens on Linux, where WebKitGTK and GTK do two things a person
//! using the app never asked for.
//!
//! **Pinching** scaled the whole window, toolbar and all, and left it
//! scrolled off to one side: easy to do by accident with two fingers
//! scrolling, on a touchscreen or a trackpad. It is turned off. Settings →
//! UI scale is how the app's size is changed.
//!
//! **The on-screen keyboard** is shown when a text field is tapped, and only then.
//!
//! Left to itself GTK guesses, wrongly both ways. It asks for the keyboard
//! at the end of any tap in the window while a field has the cursor, so
//! pressing a button in the toolbar brings it up (the document keeps the
//! cursor). And a field's first tap doesn't: WebKit gives the field the
//! cursor once the finger has lifted, after GTK has looked.
//!
//! So GTK is told not to guess (`INHIBIT_OSK`, which only stops that), and
//! the page says when a field was tapped (src/touch-keyboard.ts).
//!
//! The keyboard's part is for Wayland only. Windows and Macs do both
//! themselves.

/// Turn WebKit's pinch to zoom off in the main window, from setup.
pub fn no_pinch_zoom(window: &tauri::WebviewWindow) {
    #[cfg(target_os = "linux")]
    let _ = window.with_webview(|wv| {
        use gtk::glib::{gobject_ffi, object::ObjectExt, translate::IntoGlib, types::StaticType};
        // Where WebKitGTK keeps it (WebKitWebViewBase.cpp). A version that
        // keeps it elsewhere still zooms, and nothing else changes.
        //
        // Its "begin" is left alone: that is what stops two fingers lifted
        // from being a tap on whatever is under them.
        //
        // SAFETY: WebKitGTK sets this data to a GtkGestureZoom of its own,
        // alive as long as the view, and this is the main thread.
        unsafe {
            let Some(zoom) = wv.inner().data::<gtk::glib::ffi::gpointer>("wk-view-zoom-gesture") else { return };
            for signal in [c"scale-changed", c"end"] {
                let id = gobject_ffi::g_signal_lookup(signal.as_ptr(), gtk::GestureZoom::static_type().into_glib());
                gobject_ffi::g_signal_handlers_disconnect_matched(
                    zoom.as_ptr().cast(),
                    gobject_ffi::G_SIGNAL_MATCH_ID,
                    id,
                    0,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                );
            }
        }
    });
    #[cfg(not(target_os = "linux"))]
    let _ = window;
}

/// Stop GTK's guessing in the main window, from setup.
pub fn ask_only(window: &tauri::WebviewWindow) {
    #[cfg(target_os = "linux")]
    let _ = window.with_webview(|wv| {
        use webkit2gtk::{InputHints, InputMethodContextExt, WebViewExt};
        let view = wv.inner();
        if !on_wayland(&view) {
            return;
        }
        let Some(context) = view.input_method_context() else { return };
        // WebKit sets the hints afresh for each field.
        let keep = |c: &webkit2gtk::InputMethodContext| {
            let hints = c.input_hints();
            if !hints.contains(InputHints::INHIBIT_OSK) {
                c.set_input_hints(hints | InputHints::INHIBIT_OSK);
            }
        };
        context.connect_input_hints_notify(keep);
        keep(&context);
    });
    #[cfg(not(target_os = "linux"))]
    let _ = window;
}

/// A field was tapped: show the keyboard.
///
/// The desktop shows it for a field that has the cursor and asks for text
/// again. GTK asks once for each input context that takes the cursor, so
/// another takes it for a moment, and the page's takes it back.
#[tauri::command(async)]
pub fn show_touch_keyboard(window: tauri::WebviewWindow) {
    #[cfg(target_os = "linux")]
    let _ = window.with_webview(|wv| {
        use gtk::prelude::{IMContextExt, WidgetExt};
        use webkit2gtk::{InputMethodContextExt, WebViewExt};
        thread_local!(static OTHER: gtk::IMMulticontext = gtk::IMMulticontext::new());
        let view = wv.inner();
        if !on_wayland(&view) {
            return;
        }
        let Some(context) = view.input_method_context() else { return };
        OTHER.with(|other| {
            other.set_client_window(view.window().as_ref());
            other.focus_in();
        });
        context.notify_focus_in();
    });
    #[cfg(not(target_os = "linux"))]
    let _ = window;
}

#[cfg(target_os = "linux")]
fn on_wayland(view: &webkit2gtk::WebView) -> bool {
    use gtk::{glib::prelude::ObjectExt, prelude::WidgetExt};
    view.display().type_().name() == "GdkWaylandDisplay"
}
