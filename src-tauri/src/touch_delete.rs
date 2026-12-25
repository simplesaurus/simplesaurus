//! Backspace on an on-screen keyboard, on Linux.
//!
//! GNOME's keyboard doesn't press Backspace: it asks the app to delete the
//! text before the cursor. GTK passes that on, and WebKitGTK doesn't listen
//! (WebKitInputMethodContextImplGtk.cpp connects GTK's other signals and not
//! `delete-surrounding`), so nothing happened.
//!
//! So Backspace is pressed for it, and the editor does what it does for a
//! real keyboard's: at the start of a bullet it takes the bullet away, and
//! a selection goes in one.
//!
//! Wayland only: that is where GNOME's keyboard asks this way.

/// Answer the on-screen keyboard's deleting in the main window, from setup.
pub fn press_backspace(window: &tauri::WebviewWindow) {
    #[cfg(target_os = "linux")]
    let _ = window.with_webview(|wv| {
        use gtk::glib::{object::ObjectExt, prelude::StaticType, translate::IntoGlib};
        use gtk::prelude::WidgetExt;
        use webkit2gtk::{InputMethodContext, WebViewExt};
        let view = wv.inner();
        if view.display().type_().name() != "GdkWaylandDisplay" {
            return;
        }
        // A WebKitGTK that listens one day would delete as well, and from
        // the wrong place: it counts from the start of the text being
        // edited and deletes from the start of the page
        // (WebPage::deleteSurrounding).
        if let Some(context) = view.input_method_context() {
            use gtk::glib::{gobject_ffi, translate::ToGlibPtr};
            // SAFETY: the context is alive, and this is the main thread.
            unsafe {
                let id = gobject_ffi::g_signal_lookup(c"delete-surrounding".as_ptr(), InputMethodContext::static_type().into_glib());
                let of: *mut webkit2gtk::ffi::WebKitInputMethodContext = context.to_glib_none().0;
                gobject_ffi::g_signal_handlers_disconnect_matched(
                    of.cast(),
                    gobject_ffi::G_SIGNAL_MATCH_ID,
                    id,
                    0,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                );
            }
        }
        listen(&view);
    });
    #[cfg(not(target_os = "linux"))]
    let _ = window;
}

/// WebKit keeps its GTK context to itself, so every GTK context's request
/// is heard, and answered while the page has the cursor.
#[cfg(target_os = "linux")]
fn listen(view: &webkit2gtk::WebView) {
    use gtk::glib::{clone::Downgrade, ffi, gobject_ffi, prelude::StaticType, translate::IntoGlib, WeakRef};
    use gtk::prelude::WidgetExt;

    /// `values`: the context, where the text starts from the cursor, and its length.
    unsafe extern "C" fn asked(_: *mut gobject_ffi::GSignalInvocationHint, n: u32, values: *const gobject_ffi::GValue, view: ffi::gpointer) -> ffi::gboolean {
        // SAFETY: GTK's signal has these three values; `view` is the
        // WeakRef given with this function, which is never taken back.
        let (context, count, view) = unsafe {
            if n < 3 {
                return ffi::GTRUE;
            }
            let context = gobject_ffi::g_value_get_object(values);
            // The one inside it asks first, then it does.
            let outer = gobject_ffi::g_type_check_instance_is_a(context.cast(), gtk::IMMulticontext::static_type().into_glib()) != 0;
            (outer, gobject_ffi::g_value_get_int(values.add(2)), &*(view as *const WeakRef<webkit2gtk::WebView>))
        };
        if let (true, Some(view)) = (context && count > 0, view.upgrade()) {
            if view.has_focus() {
                delete(&view, count);
            }
        }
        ffi::GTRUE
    }

    let view = Box::into_raw(Box::new(view.downgrade()));
    // SAFETY: `asked` has the shape of a GSignalEmissionHook, and `view`
    // lives as long as the app.
    unsafe {
        // The class makes the signal: it must exist to be looked up.
        gobject_ffi::g_type_class_ref(gtk::IMMulticontext::static_type().into_glib());
        let id = gobject_ffi::g_signal_lookup(c"delete-surrounding".as_ptr(), gtk::IMContext::static_type().into_glib());
        if id != 0 {
            gobject_ffi::g_signal_add_emission_hook(id, 0, Some(asked), view.cast(), None);
        }
    }
}

/// Delete `count` characters before the cursor, or what is selected.
#[cfg(target_os = "linux")]
fn delete(view: &webkit2gtk::WebView, count: i32) {
    use webkit2gtk::WebViewExt;
    // Several at once: a selection, or a word once the key has been held
    // for long. WebKit is sent the two in this order.
    if count > 1 {
        view.evaluate_javascript(&select_back(count), None, None, gtk::gio::Cancellable::NONE, |_| {});
    }
    backspace(view);
}

/// Selects the `count` characters before the cursor, unless something is
/// selected already.
#[cfg(target_os = "linux")]
fn select_back(count: i32) -> String {
    format!(
        "(() => {{
  const at = document.activeElement;
  if (at && typeof at.selectionStart === 'number') {{
    if (at.selectionStart === at.selectionEnd) at.setSelectionRange(Math.max(0, at.selectionStart - {count}), at.selectionEnd);
    return;
  }}
  const s = getSelection();
  if (s && s.isCollapsed) for (let i = 0; i < {count}; i++) s.modify('extend', 'backward', 'character');
}})()"
    )
}

/// Press and release Backspace in the window.
#[cfg(target_os = "linux")]
fn backspace(view: &webkit2gtk::WebView) {
    use gtk::prelude::{SeatExt, WidgetExt};
    use gtk::{gdk, glib::translate::{from_glib_full, ToGlibPtr}};
    let Some(window) = view.window() else { return };
    let display = view.display();
    let key = *gdk::keys::constants::BackSpace;
    let code = gdk::Keymap::for_display(&display).and_then(|k| k.entries_for_keyval(key).first().map(|e| e.keycode())).unwrap_or(22);
    let keyboard = display.default_seat().and_then(|s| s.keyboard());
    for kind in [gdk::ffi::GDK_KEY_PRESS, gdk::ffi::GDK_KEY_RELEASE] {
        // SAFETY: gdk_event_new gives a zeroed event of this kind, which
        // owns the reference to the window put in it and is freed with it.
        let event: gdk::Event = unsafe {
            let event = gdk::ffi::gdk_event_new(kind);
            let press = &mut (*event).key;
            press.window = window.to_glib_full();
            press.time = gtk::current_event_time();
            press.keyval = key;
            press.hardware_keycode = code as u16;
            if let Some(keyboard) = &keyboard {
                gdk::ffi::gdk_event_set_device(event, keyboard.to_glib_none().0);
            }
            from_glib_full(event)
        };
        view.event(&event);
    }
}
