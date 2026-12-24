//! Read-only Git data for the desktop Changes panel. Never accept a revision,
//! run Git commands, or return working tree contents to the caller.
mod parallel;

use std::fs;
use std::io::{self, Write};
use std::path::Path;

use git2::{
    ConfigLevel, FileMode, Index, IndexEntryExtendedFlag, IndexEntryFlag, ObjectType, Repository,
    Status, StatusEntry, StatusOptions,
};

use crate::paths::{canonical_root, is_blocked_name};

const MAX_FILES: usize = 300;
const MAX_VIEW: usize = 256 << 10;
const REPOSITORY: &str = "repository unavailable";
const FILE: &str = "file unavailable";

pub fn run(command: &str, args: &[String]) -> Result<(), String> {
    let (root, selected) = match (command, args) {
        ("git-status", [flag, root]) if flag == "--root" => (root, None),
        ("git-inspect", [flag, root, file]) if flag == "--root" && reviewable(file) => {
            (root, Some(file.as_str()))
        }
        _ => return Err("invalid Git request".into()),
    };
    // SAFETY: this single-command process has not started any threads or opened
    // a repository. Disable ambient config, attributes and ignore files once.
    for level in [ConfigLevel::System, ConfigLevel::XDG, ConfigLevel::Global] {
        unsafe { git2::opts::set_search_path(level, "") }.map_err(|_| REPOSITORY)?;
    }
    let repo = open(root)?;
    let data = read(&repo, selected)?;
    io::stdout()
        .lock()
        .write_all(&data)
        .map_err(|_| "cannot write Git result".into())
}

fn open(raw: &str) -> Result<Repository, &'static str> {
    let root = canonical_root(raw).map_err(|_| REPOSITORY)?;
    let dot_git = root.join(".git");
    let meta = fs::symlink_metadata(&dot_git).map_err(|_| REPOSITORY)?;
    if !meta.is_dir() && !meta.is_file() {
        return Err(REPOSITORY);
    }
    // Repository::open never searches parents or honors GIT_DIR. A linked
    // worktree has a .git file and a backlink from its private Git directory.
    let repo = Repository::open(raw).map_err(|_| REPOSITORY)?;
    if repo.workdir().and_then(|p| p.canonicalize().ok()).as_ref() != Some(&root)
        || (meta.is_file() && !repo.is_worktree())
        || (meta.is_dir() && repo.path().canonicalize().ok().as_ref() != Some(&dot_git))
    {
        return Err(REPOSITORY);
    }
    Ok(repo)
}

fn reviewable(path: &str) -> bool {
    path.len() <= 1024
        && !path.contains(['\\', ':', '\r', '\n', '\t', '\0'])
        && path.split('/').all(|part| {
            !part.is_empty()
                && !part.starts_with('.')
                && !part.ends_with([' ', '.'])
                && !part.eq_ignore_ascii_case("vendor")
                && !is_blocked_name(&part.to_lowercase())
        })
}

fn eligible(entry: &StatusEntry<'_>) -> bool {
    entry.path().is_ok_and(reviewable)
        && !entry
            .status()
            .intersects(Status::IGNORED | Status::WT_UNREADABLE)
        && [entry.head_to_index(), entry.index_to_workdir()]
            .into_iter()
            .flatten()
            .flat_map(|delta| [delta.old_file(), delta.new_file()])
            .all(|file| !matches!(file.mode(), FileMode::Link | FileMode::Commit))
}

// libgit2 can mark a missing skip-worktree entry as deleted. In a sparse
// checkout that absence is intentional. Retain any staged status.
fn status(index: &Index, name: &str, mut flags: Status) -> Status {
    if flags.is_wt_deleted()
        && let Some(entry) = index.get_path(Path::new(name), 0)
        && (IndexEntryExtendedFlag::from_bits_truncate(entry.flags_extended).is_skip_worktree()
            || IndexEntryFlag::from_bits_truncate(entry.flags).is_valid())
    {
        flags.remove(Status::WT_DELETED);
    }
    flags
}

fn status_options() -> StatusOptions {
    let mut options = StatusOptions::new();
    options
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false)
        .exclude_submodules(true)
        .renames_head_to_index(false)
        .renames_index_to_workdir(false)
        .sort_case_sensitively(true)
        .update_index(false);
    options
}

fn read(repo: &Repository, selected: Option<&str>) -> Result<Vec<u8>, &'static str> {
    // The host authorizes the exact name from its current page. Recheck its
    // status against disk without scanning unrelated working directories.
    if let Some(file) = selected {
        let mut options = status_options();
        options
            .disable_pathspec_match(true)
            .pathspec(file)
            .map_err(|_| FILE)?;
        let entries = repo.statuses(Some(&mut options)).map_err(|_| REPOSITORY)?;
        let entry = entries
            .iter()
            .find(|e| e.path_bytes() == file.as_bytes() && eligible(e))
            .ok_or(FILE)?;
        let index = repo.index().map_err(|_| REPOSITORY)?;
        let flags = status(&index, file, entry.status());
        if flags.is_empty() {
            return Err(FILE);
        }
        return inspect(repo, file, flags);
    }

    let rows = match parallel::scan(repo) {
        Some(rows) => rows,
        None => page(repo, &[])?,
    };
    let mut out = Vec::new();
    for (i, (_, name, code)) in rows.into_iter().enumerate() {
        if i == MAX_FILES {
            out.push(0); // Empty record means more eligible files exist.
            break;
        }
        out.extend_from_slice(&code);
        out.push(b' ');
        out.extend_from_slice(name.as_bytes());
        out.push(0);
    }
    Ok(out)
}

// Order by tracked before untracked, then by path, as in porcelain v1.
type Row = (bool, String, [u8; 2]);

fn page(repo: &Repository, roots: &[String]) -> Result<Vec<Row>, &'static str> {
    // In-memory rules prune excluded untracked trees before libgit2 walks
    // them. Tracked paths still need eligible().
    repo.add_ignore_rule(".*/\nnode_modules/\nvendor/\ntarget/\ndist/\n")
        .map_err(|_| REPOSITORY)?;
    let mut options = status_options();
    for root in roots {
        options
            .disable_pathspec_match(true)
            .pathspec(root)
            .map_err(|_| REPOSITORY)?;
    }
    let entries = repo.statuses(Some(&mut options)).map_err(|_| REPOSITORY)?;
    let index = repo.index().map_err(|_| REPOSITORY)?;
    let mut rows = Vec::new();
    for untracked in [false, true] {
        for entry in entries
            .iter()
            .filter(|e| (e.status() == Status::WT_NEW) == untracked)
            .filter(eligible)
        {
            let name = entry.path().map_err(|_| FILE)?;
            let flags = status(&index, name, entry.status());
            if !flags.is_empty() {
                rows.push((untracked, name.to_owned(), codes(&index, name, flags)?));
                if rows.len() > MAX_FILES {
                    return Ok(rows);
                }
            }
        }
    }
    Ok(rows)
}

fn codes(index: &Index, name: &str, status: Status) -> Result<[u8; 2], &'static str> {
    if status.is_conflicted() {
        let stages = index
            .conflict_get(Path::new(name))
            .map_err(|_| REPOSITORY)?;
        return Ok(*match (
            stages.ancestor.is_some(),
            stages.our.is_some(),
            stages.their.is_some(),
        ) {
            (true, false, false) => b"DD",
            (false, true, false) => b"AU",
            (true, true, false) => b"UD",
            (false, false, true) => b"UA",
            (true, false, true) => b"DU",
            (false, true, true) => b"AA",
            (true, true, true) => b"UU",
            _ => return Err(REPOSITORY),
        });
    }
    if status == Status::WT_NEW {
        return Ok(*b"??");
    }
    let index = if status.is_index_new() {
        if let Some(entry) = index.get_path(Path::new(name), 0)
            && IndexEntryExtendedFlag::from_bits_truncate(entry.flags_extended).is_intent_to_add()
        {
            return Ok(*if status.is_wt_deleted() { b" D" } else { b" A" });
        }
        b'A'
    } else if status.is_index_deleted() {
        b'D'
    } else if status.is_index_typechange() {
        b'T'
    } else if status.is_index_modified() {
        b'M'
    } else {
        b' '
    };
    // A staged deletion followed by a new working file has one UI row (D?).
    let work = if status.is_wt_new() {
        b'?'
    } else if status.is_wt_deleted() {
        b'D'
    } else if status.is_wt_typechange() {
        b'T'
    } else if status.is_wt_modified() {
        b'M'
    } else {
        b' '
    };
    Ok([index, work])
}

fn inspect(repo: &Repository, name: &str, status: Status) -> Result<Vec<u8>, &'static str> {
    let deleted = status.is_wt_deleted() || (status.is_index_deleted() && !status.is_wt_new());
    let mut out = if deleted {
        b"deleted\0".to_vec()
    } else {
        b"worktree\0".to_vec()
    };
    if status == Status::WT_NEW || status.is_index_new() {
        return Ok(out);
    }
    let tree = repo
        .head()
        .and_then(|h| h.peel_to_tree())
        .map_err(|_| FILE)?;
    let entry = match tree.get_path(Path::new(name)) {
        Ok(entry) => entry,
        Err(e) if status.is_conflicted() && e.code() == git2::ErrorCode::NotFound => {
            return Ok(out);
        }
        Err(_) => return Err(FILE),
    };
    if !matches!(entry.filemode(), 0o100644 | 0o100755) {
        return Err(FILE);
    }
    let (size, kind) = repo
        .odb()
        .and_then(|db| db.read_header(entry.id()))
        .map_err(|_| FILE)?;
    if size > MAX_VIEW || kind != ObjectType::Blob {
        return Err(FILE);
    }
    let blob = repo.find_blob(entry.id()).map_err(|_| FILE)?;
    let bytes = blob.content();
    if bytes.len() != size
        || bytes.contains(&0)
        || str::from_utf8(bytes).is_err()
        || bytes.iter().filter(|&&b| b == b'\n').count() > 3500
    {
        return Err(FILE);
    }
    out.extend_from_slice(bytes);
    Ok(out)
}
