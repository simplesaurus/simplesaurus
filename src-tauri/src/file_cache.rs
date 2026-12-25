//! What was worked out from a file, kept until the file changes. Reading
//! every document each time the home page, word completion or search asks
//! costs seconds on a computer whose disk is busy; asking for a file's
//! time and size doesn't.

use crate::library::read_text;
use crate::lock;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

/// How a file looks from outside. On Unix the time its details last changed
/// too, which a program can't set back (a sync tool restores the other).
#[derive(PartialEq, Clone, Copy)]
struct Stamp {
    modified: SystemTime,
    len: u64,
    changed: (i64, i64),
}

impl Stamp {
    fn of(path: &Path) -> Option<Stamp> {
        let meta = std::fs::metadata(path).ok()?;
        #[cfg(unix)]
        let changed = {
            use std::os::unix::fs::MetadataExt;
            (meta.ctime(), meta.ctime_nsec())
        };
        #[cfg(not(unix))]
        let changed = (0, 0);
        Some(Stamp { modified: meta.modified().unwrap_or(SystemTime::UNIX_EPOCH), len: meta.len(), changed })
    }

    /// Whether another write would show: file times are coarse (two seconds
    /// on a USB stick), so a file written a moment ago can be written again
    /// at the same size and look the same. It is read again until it settles.
    fn settled(&self) -> bool {
        SystemTime::now().duration_since(self.modified).is_ok_and(|d| d > Duration::from_secs(3))
    }
}

pub(crate) struct FileCache<T>(Mutex<HashMap<PathBuf, (Stamp, Arc<T>)>>);

impl<T> Default for FileCache<T> {
    fn default() -> Self {
        FileCache(Mutex::default())
    }
}

impl<T> FileCache<T> {
    /// What `make` gives for the text of the file at `path`: from last time
    /// if the file is the same. None: it can't be read.
    pub fn get(&self, path: &Path, make: impl FnOnce(&str) -> T) -> Option<Arc<T>> {
        let stamp = Stamp::of(path)?;
        if let Some((was, made)) = lock(&self.0).get(path) {
            if *was == stamp {
                return Some(made.clone());
            }
        }
        // (Looked at before reading: a write in between is seen next time.)
        let settled = stamp.settled();
        let made = Arc::new(make(&read_text(path).ok()?));
        let mut all = lock(&self.0);
        if settled {
            all.insert(path.to_owned(), (stamp, made.clone()));
        } else {
            all.remove(path);
        }
        Some(made)
    }

    /// Forget files that are gone, once they are many beside the `now` there are.
    pub fn tidy(&self, now: usize) {
        let mut all = lock(&self.0);
        if all.len() > now + now / 4 + 32 {
            all.retain(|path, _| path.exists());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::fs;

    #[test]
    fn a_file_is_read_again_only_when_it_has_changed() {
        let d = std::env::temp_dir().join(format!("simplesaurus-file-cache-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let file = d.join("a.md");
        let (cache, reads) = (FileCache::<String>::default(), Cell::new(0));
        let get = || {
            cache.get(&file, |t| {
                reads.set(reads.get() + 1);
                t.to_owned()
            })
        };
        let age = |secs| fs::File::options().write(true).open(&file).unwrap().set_modified(SystemTime::now() - Duration::from_secs(secs)).unwrap();
        assert!(get().is_none());
        // Written a moment ago: another write of the same size may not show.
        fs::write(&file, "one").unwrap();
        assert_eq!(*get().unwrap(), "one");
        fs::write(&file, "two").unwrap();
        assert_eq!(*get().unwrap(), "two");
        // Settled: read once.
        age(60);
        reads.set(0);
        assert_eq!((*get().unwrap()).as_str(), "two");
        assert_eq!((*get().unwrap()).as_str(), "two");
        assert_eq!(reads.get(), 1);
        fs::write(&file, "three").unwrap();
        age(30);
        assert_eq!(*get().unwrap(), "three");
        assert_eq!(reads.get(), 2);
        fs::remove_file(&file).unwrap();
        assert!(get().is_none());
        fs::remove_dir_all(&d).unwrap();
    }
}
