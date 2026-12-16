//! The links of a PDF. WebKitGTK prints a page's links as plain text, so
//! Download PDF asks the page where they are (LINKS in print.ts) and writes
//! them into the printed file here: web addresses, and places in the
//! document (a citation's entry in the references, a heading).

use lopdf::{dictionary, Document, Object, ObjectId, StringFormat};
use serde::Deserialize;
use std::path::Path;

/// One area to click. Places are fractions of the page, from its top left;
/// pages count from 0.
#[derive(Deserialize)]
struct Link {
    page: usize,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    /// A web, mail or telephone address…
    url: Option<String>,
    /// …or a place in the document.
    to: Option<Place>,
}

#[derive(Deserialize)]
struct Place {
    page: usize,
    y: f32,
}

/// Write `links` (what `plLinks()` gave) into the PDF at `path`.
pub fn add_links(path: &Path, links: &str) -> Result<(), String> {
    let links: Vec<Link> = serde_json::from_str(links).map_err(|e| e.to_string())?;
    if links.is_empty() {
        return Ok(());
    }
    let mut pdf = Document::load(path).map_err(|e| e.to_string())?;
    write_links(&mut pdf, &links)?;
    // Whole in memory first: a fault while writing it out leaves the file as it was.
    let mut bytes = Vec::new();
    pdf.save_to(&mut bytes).map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}

fn write_links(pdf: &mut Document, links: &[Link]) -> Result<(), String> {
    let pages: Vec<(ObjectId, [f32; 4])> = pdf.get_pages().into_values().map(|id| (id, media_box(pdf, id))).collect();
    let mut annotations: Vec<Vec<Object>> = vec![Vec::new(); pages.len()];
    for link in links {
        let Some(&(_, [left, bottom, right, top])) = pages.get(link.page) else { continue };
        let (width, height) = (right - left, top - bottom);
        let x = left + link.x * width;
        let y = top - link.y * height;
        let mut annotation = dictionary! {
            "Type" => "Annot",
            "Subtype" => "Link",
            "Rect" => vec![x.into(), (y - link.h * height).into(), (x + link.w * width).into(), y.into()],
            "Border" => vec![0.into(), 0.into(), 0.into()],
            // Printed with the page, as PDF/A asks (there is nothing to see).
            "F" => 4,
        };
        if let Some(url) = &link.url {
            annotation.set("A", dictionary! { "S" => "URI", "URI" => Object::String(url.as_bytes().to_vec(), StringFormat::Literal) });
        } else if let Some((place, &(page, [_, bottom, _, top]))) = link.to.as_ref().and_then(|p| Some((p, pages.get(p.page)?))) {
            annotation.set("Dest", vec![page.into(), "XYZ".into(), Object::Null, (top - place.y * (top - bottom)).into(), Object::Null]);
        } else {
            continue;
        }
        let id = pdf.add_object(annotation);
        annotations[link.page].push(id.into());
    }
    for ((page, _), new) in pages.into_iter().zip(annotations) {
        if new.is_empty() {
            continue;
        }
        // (With any the page has already, in it or in an object of their own.)
        let mut all = pdf
            .get_dictionary(page)
            .and_then(|p| p.get(b"Annots"))
            .and_then(|a| pdf.dereference(a))
            .and_then(|(_, a)| a.as_array().cloned())
            .unwrap_or_default();
        all.extend(new);
        pdf.get_object_mut(page).and_then(Object::as_dict_mut).map_err(|e| e.to_string())?.set("Annots", all);
    }
    Ok(())
}

/// A page's size, its own or its parent's: left, bottom, right, top (A4 if
/// neither says).
fn media_box(pdf: &Document, page: ObjectId) -> [f32; 4] {
    let mut at = pdf.get_dictionary(page).ok();
    // (A limit, so that a file whose parents go round in a circle ends.)
    for _ in 0..32 {
        let Some(dict) = at else { break };
        if let Ok((_, Object::Array(sides))) = dict.get(b"MediaBox").and_then(|b| pdf.dereference(b)) {
            let sides: Vec<f32> = sides.iter().filter_map(|n| n.as_float().ok()).collect();
            if let Ok(sides) = sides.try_into() {
                return sides;
            }
        }
        at = dict.get(b"Parent").and_then(Object::as_reference).and_then(|id| pdf.get_dictionary(id)).ok();
    }
    [0.0, 0.0, 595.0, 842.0]
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Two pages, 200 × 100, the size given by their parent.
    fn two_pages() -> Document {
        let mut pdf = Document::with_version("1.4");
        let parent = pdf.new_object_id();
        let pages: Vec<Object> = (0..2).map(|_| pdf.add_object(dictionary! { "Type" => "Page", "Parent" => parent }).into()).collect();
        pdf.objects.insert(parent, dictionary! { "Type" => "Pages", "Count" => 2, "Kids" => pages, "MediaBox" => vec![0.into(), 0.into(), 200.into(), 100.into()] }.into());
        let catalog = pdf.add_object(dictionary! { "Type" => "Catalog", "Pages" => parent });
        pdf.trailer.set("Root", catalog);
        pdf
    }

    #[test]
    fn links_are_written_into_the_file_where_the_page_says_they_are() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.pdf");
        two_pages().save(&path).unwrap();
        add_links(
            &path,
            r##"[{"page":0,"x":0.1,"y":0.2,"w":0.5,"h":0.1,"url":"https://example.com/a(b)"},
                {"page":0,"x":0,"y":0,"w":0.1,"h":0.1,"to":{"page":1,"y":0.25}},
                {"page":7,"x":0,"y":0,"w":0.1,"h":0.1,"url":"https://example.com/no-such-page"}]"##,
        )
        .unwrap();

        let pdf = Document::load(&path).unwrap();
        let pages: Vec<ObjectId> = pdf.get_pages().into_values().collect();
        let on = |page: ObjectId| pdf.get_page_annotations(page).unwrap();
        let numbers = |o: &Object| o.as_array().unwrap().iter().map(|n| n.as_float().unwrap().round() as i32).collect::<Vec<_>>();
        let first = on(pages[0]);
        assert_eq!(first.len(), 2);
        assert_eq!(numbers(first[0].get(b"Rect").unwrap()), [20, 70, 120, 80]);
        assert_eq!(first[0].get(b"A").unwrap().as_dict().unwrap().get(b"URI").unwrap().as_str().unwrap(), b"https://example.com/a(b)");
        let dest = first[1].get(b"Dest").unwrap().as_array().unwrap();
        assert_eq!(dest[0].as_reference().unwrap(), pages[1]);
        assert_eq!(dest[3].as_float().unwrap(), 75.0);
        assert!(on(pages[1]).is_empty());
    }

    #[test]
    fn a_document_with_no_links_is_left_as_it_was_printed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.pdf");
        std::fs::write(&path, "as printed").unwrap();
        add_links(&path, "[]").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "as printed");
    }
}
