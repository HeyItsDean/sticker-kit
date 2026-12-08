//! Writes a sticker to a real file so other apps can receive it.

use std::fs;
use std::io::{Error, ErrorKind, Result};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// Writes `bytes` to `<root>/<unique>/<name>` and returns that path.
pub fn write(root: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf> {
    // The name comes from the web view, so it must be a bare file name.
    if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', ':']) {
        return Err(Error::new(ErrorKind::InvalidInput, "not a plain file name"));
    }
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let folder = root.join(format!("{stamp}-{}", SEQUENCE.fetch_add(1, Ordering::Relaxed)));
    fs::create_dir_all(&folder)?;
    let path = folder.join(name);
    fs::write(&path, bytes)?;
    Ok(path)
}

pub fn contains(root: &Path, path: &Path) -> bool {
    path.starts_with(root) && !path.components().any(|c| c == Component::ParentDir)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("stickerkit-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn writes_the_file_under_its_own_name() {
        let root = temp("write");
        let path = write(&root, "Party Cat 😂.gif", b"GIF89a").unwrap();
        assert!(path.starts_with(&root));
        assert_eq!(path.file_name().unwrap(), "Party Cat 😂.gif");
        assert_eq!(fs::read(path).unwrap(), b"GIF89a");
    }

    #[test]
    fn keeps_two_stickers_with_the_same_name_apart() {
        let root = temp("same");
        let first = write(&root, "a.png", b"one").unwrap();
        let second = write(&root, "a.png", b"two").unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read(first).unwrap(), b"one");
    }

    #[test]
    fn refuses_names_that_could_escape_the_folder() {
        let root = temp("escape");
        for name in ["", ".", "..", "../a.png", "a/b.png", "a\\b.png", "/etc/passwd", "C:evil.png"] {
            assert!(write(&root, name, b"x").is_err(), "accepted {name:?}");
        }
    }

    #[test]
    fn recognises_only_paths_inside_the_folder() {
        let root = Path::new("/cache/outbox");
        assert!(contains(root, Path::new("/cache/outbox/1/a.gif")));
        assert!(!contains(root, Path::new("/cache/other/a.gif")));
        assert!(!contains(root, Path::new("/cache/outbox/../secret")));
    }
}
