//! Download PDF: an export's pages printed straight to a file, with no
//! print dialog. The export (print.ts) is loaded into a hidden window, given
//! a moment to lay out its pages, and printed by the window's own browser
//! engine to the chosen file, at the document's paper size with no margins
//! (the export draws its own). WebKitGTK prints links as plain text, so the
//! page says where they are and pdf_links.rs writes them into the file.
//!
//! Linux (WebKitGTK) for now; elsewhere the app falls back to Print.

use tauri::AppHandle;

#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn export_pdf(app: AppHandle, html: String, name: String, width_mm: f64, height_mm: f64) -> Result<Option<String>, String> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    use webkit2gtk::{LoadEvent, PrintOperationExt, WebViewExt};

    // Where to save it: asked here, so the window can't name any other path.
    let picker = app.clone();
    let chosen = tauri::async_runtime::spawn_blocking(move || {
        use tauri_plugin_dialog::DialogExt;
        picker.dialog().file().set_file_name(&name).add_filter("PDF", &["pdf"]).blocking_save_file()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(chosen) = chosen else { return Ok(None) };
    let path = chosen.into_path().map_err(|e| e.to_string())?.display().to_string();

    let label = format!("pdf-{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0));
    let window = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External("about:blank".parse().unwrap()))
        .visible(false)
        .inner_size(900.0, 1200.0)
        .build()
        .map_err(|e| e.to_string())?;
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<String, String>>();
    let tx = std::sync::Arc::new(std::sync::Mutex::new(Some(tx)));
    let uri = file_uri(&path);
    window
        .with_webview(move |wv| {
            let view = wv.inner();
            let done = tx.clone();
            let started = std::rc::Rc::new(std::cell::Cell::new(false));
            view.connect_load_changed(move |view, event| {
                if event != LoadEvent::Finished || started.get() {
                    return;
                }
                started.set(true);
                let view = view.clone();
                let done = done.clone();
                let uri = uri.clone();
                // The export lays out its pages when it has loaded.
                gtk::glib::timeout_add_local_once(std::time::Duration::from_millis(1500), move || {
                    let settings = gtk::PrintSettings::new();
                    settings.set_printer("Print to File");
                    settings.set(gtk::PRINT_SETTINGS_OUTPUT_FILE_FORMAT, Some("pdf"));
                    settings.set(gtk::PRINT_SETTINGS_OUTPUT_URI, Some(&uri));
                    let setup = gtk::PageSetup::new();
                    let paper = gtk::PaperSize::new_custom("simplesaurus", "Simplesaurus", width_mm, height_mm, gtk::Unit::Mm);
                    setup.set_paper_size(&paper);
                    for set in [gtk::PageSetup::set_top_margin, gtk::PageSetup::set_bottom_margin, gtk::PageSetup::set_left_margin, gtk::PageSetup::set_right_margin] {
                        set(&setup, 0.0, gtk::Unit::Mm);
                    }
                    let op = webkit2gtk::PrintOperation::new(&view);
                    op.set_print_settings(&settings);
                    op.set_page_setup(&setup);
                    let links = std::rc::Rc::new(std::cell::RefCell::new(String::from("[]")));
                    let ok = done.clone();
                    let found = links.clone();
                    op.connect_finished(move |_| {
                        if let Some(tx) = crate::lock(&ok).take() {
                            let _ = tx.send(Ok(found.take()));
                        }
                    });
                    let failed = done.clone();
                    op.connect_failed(move |_, err| {
                        if let Some(tx) = crate::lock(&failed).take() {
                            let _ = tx.send(Err(err.to_string()));
                        }
                    });
                    // Where the links are (LINKS in print.ts), then print.
                    view.evaluate_javascript("plLinks()", None, None, gtk::gio::Cancellable::NONE, move |json| {
                        match json {
                            Ok(json) => *links.borrow_mut() = json.to_string(),
                            Err(e) => eprintln!("The PDF's links weren't found: {e}"),
                        }
                        op.print();
                    });
                });
            });
            view.load_html(&html, None);
        })
        .map_err(|e| e.to_string())?;
    let result = tokio::time::timeout(std::time::Duration::from_secs(90), rx).await;
    let _ = app.get_webview_window(&label).map(|w| w.destroy());
    match result {
        Ok(Ok(Ok(links))) => {
            let file = path.clone();
            tauri::async_runtime::spawn_blocking(move || crate::pdf_links::add_links(std::path::Path::new(&file), &links))
                .await
                .map_err(|e| e.to_string())?
                .map_err(|e| format!("The PDF was saved, but its links can't be clicked: {e}"))?;
            Ok(Some(path))
        }
        Ok(Ok(Err(e))) => Err(e),
        Ok(Err(_)) => Err("The PDF wasn't made.".into()),
        Err(_) => Err("Making the PDF took too long.".into()),
    }
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
pub async fn export_pdf(_app: AppHandle, _html: String, _name: String, _width_mm: f64, _height_mm: f64) -> Result<Option<String>, String> {
    Err("unsupported".into())
}

/// The address of the file at `path`, as GTK's print operation takes it: a
/// folder or name with a `#`, `%` or `?` in it ("Q3 #plans", "100% final")
/// written so that it still names that file.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn file_uri(path: &str) -> String {
    tauri::Url::from_file_path(path).map(|u| u.to_string()).unwrap_or_else(|_| format!("file://{path}"))
}

#[cfg(test)]
mod tests {
    #[cfg(unix)]
    #[test]
    fn a_pdfs_address_names_its_file_whatever_is_in_the_name() {
        assert_eq!(super::file_uri("/tmp/a.pdf"), "file:///tmp/a.pdf");
        assert_eq!(super::file_uri("/tmp/Q3 #plans/100% final?.pdf"), "file:///tmp/Q3%20%23plans/100%25%20final%3F.pdf");
    }
}
