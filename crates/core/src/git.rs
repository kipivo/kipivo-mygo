//! Read-only Git data for the desktop Changes panel. Never accept an arbitrary
//! revision expression, run Git commands, or return working tree contents.
mod parallel;
mod task;

use std::fs;
use std::io::{self, Write};
use std::path::Path;

use git2::{
    Branch, ConfigLevel, Delta, ErrorCode, FileMode, Index, IndexEntryExtendedFlag, IndexEntryFlag,
    ObjectType, Repository, Sort, Status, StatusEntry, StatusOptions,
};

use crate::paths::{canonical_root, is_blocked_name};

const MAX_FILES: usize = 300;
const MAX_COMMITS: usize = 40;
const MAX_COMMIT_FILES: usize = 200;
const MAX_VIEW: usize = 256 << 10;
const MAX_COMMIT_TEXT: usize = 256;
const REPOSITORY: &str = "repository unavailable";
const FILE: &str = "file unavailable";

pub fn run(command: &str, args: &[String]) -> Result<(), String> {
    let root = match (command, args) {
        ("git-status" | "git-summary" | "git-log" | "git-task", [flag, root])
            if flag == "--root" =>
        {
            root.as_str()
        }
        ("git-task", [flag, root, _, _, ..]) if flag == "--root" => root.as_str(),
        ("git-commit", [flag, root, id]) if flag == "--root" && valid_short_id(id) => root.as_str(),
        ("git-inspect", [flag, root, file]) if flag == "--root" && reviewable(file) => {
            root.as_str()
        }
        _ => return Err("invalid Git request".into()),
    };
    // SAFETY: this single-command process has not started any threads or opened
    // a repository. Disable ambient config, attributes and ignore files once.
    for level in [ConfigLevel::System, ConfigLevel::XDG, ConfigLevel::Global] {
        unsafe { git2::opts::set_search_path(level, "") }.map_err(|_| REPOSITORY)?;
    }
    let repo = open(root)?;
    let data = match (command, args) {
        ("git-summary", _) => summary(&repo)?,
        ("git-task", [_, _, rest @ ..]) => task::inspect(&repo, rest)?,
        ("git-status", _) => read(&repo, None)?,
        ("git-log", _) => log(&repo)?,
        ("git-commit", [_, _, id]) => commit_detail(&repo, id)?,
        ("git-inspect", [_, _, file]) => read(&repo, Some(file.as_str()))?,
        _ => unreachable!(),
    };
    io::stdout()
        .lock()
        .write_all(&data)
        .map_err(|_| "cannot write Git result".into())
}

fn valid_short_id(value: &str) -> bool {
    value.len() == 12
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

// Emit one bounded tab-separated record per commit. Text fields are normalized
// so the host can parse this small protocol without accepting embedded rows.
fn log(repo: &Repository) -> Result<Vec<u8>, &'static str> {
    let head = match repo.head() {
        Ok(reference) => match reference.target() {
            Some(oid) => oid,
            None => return Ok(Vec::new()),
        },
        Err(error) if error.code() == ErrorCode::UnbornBranch => return Ok(Vec::new()),
        Err(_) => return Err(REPOSITORY),
    };
    let mut walk = repo.revwalk().map_err(|_| REPOSITORY)?;
    walk.set_sorting(Sort::TIME | Sort::TOPOLOGICAL)
        .map_err(|_| REPOSITORY)?;
    walk.push(head).map_err(|_| REPOSITORY)?;
    let mut out = Vec::new();
    for oid in walk.take(MAX_COMMITS) {
        let oid = oid.map_err(|_| REPOSITORY)?;
        let commit = repo.find_commit(oid).map_err(|_| REPOSITORY)?;
        let author = commit.author();
        let name = author
            .name()
            .ok()
            .or_else(|| author.email().ok())
            .unwrap_or("");
        let subject = commit
            .message()
            .ok()
            .and_then(|message| message.lines().next())
            .unwrap_or("");
        let id = oid.to_string();
        let short = &id[..12.min(id.len())];
        writeln!(
            out,
            "{}\t{}\t{}\t{}",
            short,
            commit.time().seconds(),
            normalize_commit_text(name),
            normalize_commit_text(subject),
        )
        .map_err(|_| REPOSITORY)?;
    }
    Ok(out)
}

// Emit one bounded commit header followed by changed paths. The short ID is
// resolved only against the same bounded history exposed by git-log, so the
// WebView cannot pass an arbitrary revision expression to libgit2.
fn commit_detail(repo: &Repository, short_id: &str) -> Result<Vec<u8>, &'static str> {
    let head = match repo.head() {
        Ok(reference) => match reference.target() {
            Some(oid) => oid,
            None => return Err(FILE),
        },
        Err(error) if error.code() == ErrorCode::UnbornBranch => return Err(FILE),
        Err(_) => return Err(REPOSITORY),
    };
    let mut walk = repo.revwalk().map_err(|_| REPOSITORY)?;
    walk.set_sorting(Sort::TIME | Sort::TOPOLOGICAL)
        .map_err(|_| REPOSITORY)?;
    walk.push(head).map_err(|_| REPOSITORY)?;
    let mut found = None;
    for oid in walk.take(MAX_COMMITS) {
        let oid = oid.map_err(|_| REPOSITORY)?;
        if oid.to_string().starts_with(short_id) {
            if found.is_some() {
                return Err(FILE);
            }
            found = Some(oid);
        }
    }
    let oid = found.ok_or(FILE)?;
    let commit = repo.find_commit(oid).map_err(|_| FILE)?;
    let author = commit.author();
    let name = author
        .name()
        .ok()
        .or_else(|| author.email().ok())
        .unwrap_or("");
    let subject = commit
        .message()
        .ok()
        .and_then(|message| message.lines().next())
        .unwrap_or("");
    let tree = commit.tree().map_err(|_| FILE)?;
    let parent = commit
        .parents()
        .next()
        .map(|parent| parent.tree())
        .transpose()
        .map_err(|_| FILE)?;
    let diff = repo
        .diff_tree_to_tree(parent.as_ref(), Some(&tree), None)
        .map_err(|_| FILE)?;
    let mut files = Vec::new();
    let mut more = false;
    for delta in diff.deltas() {
        let Some(path) = delta
            .new_file()
            .path()
            .or_else(|| delta.old_file().path())
            .and_then(|path| path.to_str())
            .filter(|path| reviewable(path))
        else {
            continue;
        };
        if files.len() == MAX_COMMIT_FILES {
            more = true;
            break;
        }
        let status = match delta.status() {
            Delta::Added => "A",
            Delta::Deleted => "D",
            Delta::Renamed => "R",
            _ => "M",
        };
        files.push((status, path.to_owned()));
    }
    let mut out = Vec::new();
    writeln!(
        out,
        "C\t{}\t{}\t{}\t{}\t{}",
        &oid.to_string()[..12],
        commit.time().seconds(),
        normalize_commit_text(name),
        normalize_commit_text(subject),
        if more { 1 } else { 0 },
    )
    .map_err(|_| REPOSITORY)?;
    for (status, path) in files {
        writeln!(out, "F\t{status}\t{path}").map_err(|_| REPOSITORY)?;
    }
    Ok(out)
}

fn normalize_commit_text(value: &str) -> String {
    value
        .chars()
        .filter(|character| *character != '\t' && *character != '\r' && *character != '\n')
        .take(MAX_COMMIT_TEXT)
        .collect()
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

fn valid_ref_label(label: &str) -> bool {
    !label.is_empty() && label.len() <= 255 && !label.bytes().any(|b| b < 0x20 || b == 0x7f)
}

fn upstream_oid(
    repo: &Repository,
    head_ref: git2::Reference<'_>,
    branch_name: &str,
) -> Option<git2::Oid> {
    if head_ref.is_branch()
        && let Ok(upstream) = Branch::wrap(head_ref).upstream()
        && let Some(oid) = upstream.get().target()
    {
        return Some(oid);
    }
    if branch_name.is_empty() {
        return None;
    }
    let cfg = repo.config().ok()?;
    let remote = cfg
        .get_string(&format!("branch.{branch_name}.remote"))
        .ok()?;
    let merge = cfg
        .get_string(&format!("branch.{branch_name}.merge"))
        .ok()?;
    let target_branch = merge.strip_prefix("refs/heads/")?;
    if remote == "." {
        repo.refname_to_id(&merge).ok()
    } else {
        repo.refname_to_id(&format!("refs/remotes/{remote}/{target_branch}"))
            .ok()
    }
}

fn summary(repo: &Repository) -> Result<Vec<u8>, &'static str> {
    let worktree = if repo.is_worktree() { "1" } else { "0" };
    let (state, branch, head, ahead, behind) = match repo.head() {
        Err(err) if matches!(err.code(), ErrorCode::UnbornBranch | ErrorCode::NotFound) => {
            let unborn_branch = repo
                .find_reference("HEAD")
                .ok()
                .and_then(|reference| {
                    reference
                        .symbolic_target()
                        .ok()
                        .flatten()
                        .and_then(|target| target.strip_prefix("refs/heads/"))
                        .filter(|name| valid_ref_label(name))
                        .map(str::to_owned)
                })
                .unwrap_or_default();
            ("unborn", unborn_branch, String::new(), 0usize, 0usize)
        }
        Ok(head_ref) => {
            let detached = repo.head_detached().map_err(|_| REPOSITORY)?;
            let local_oid = head_ref.peel_to_commit().ok().map(|commit| commit.id());
            let short_oid = local_oid
                .map(|oid| oid.to_string()[..12].to_owned())
                .unwrap_or_default();
            if detached {
                ("detached", String::new(), short_oid, 0, 0)
            } else {
                let branch_name = head_ref
                    .shorthand()
                    .ok()
                    .filter(|name| valid_ref_label(name))
                    .unwrap_or("")
                    .to_owned();
                let (ahead, behind) = if let Some(local) = local_oid
                    && let Some(remote) = upstream_oid(repo, head_ref, &branch_name)
                    && let Ok(counts) = repo.graph_ahead_behind(local, remote)
                {
                    counts
                } else {
                    (0, 0)
                };
                ("branch", branch_name, short_oid, ahead, behind)
            }
        }
        Err(_) => return Err(REPOSITORY),
    };

    let mut out = Vec::with_capacity(96);
    for field in [
        state,
        worktree,
        branch.as_str(),
        head.as_str(),
        &ahead.to_string(),
        &behind.to_string(),
    ] {
        out.extend_from_slice(field.as_bytes());
        out.push(0);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use git2::Signature;

    fn parse_summary_fields(bytes: &[u8]) -> Vec<String> {
        assert_eq!(bytes.last(), Some(&0));
        bytes[..bytes.len() - 1]
            .split(|&b| b == 0)
            .map(|part| std::str::from_utf8(part).unwrap().to_owned())
            .collect()
    }

    #[test]
    fn summary_reports_unborn_branch_and_detached_head() {
        let dir = std::env::temp_dir().join(format!(
            "kipivo-git-summary-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let repo = Repository::init(&dir).unwrap();
        repo.set_head("refs/heads/canary").unwrap();

        let unborn = parse_summary_fields(&summary(&repo).unwrap());
        assert_eq!(unborn, vec!["unborn", "0", "canary", "", "0", "0"]);

        let sig = Signature::now("Kipivo", "test@kipivo.invalid").unwrap();
        let tree_id = repo.index().unwrap().write_tree().unwrap();
        let commit_id = {
            let tree = repo.find_tree(tree_id).unwrap();
            repo.commit(Some("HEAD"), &sig, &sig, "init", &tree, &[])
                .unwrap()
        };
        let short = commit_id.to_string()[..12].to_owned();

        let on_branch = parse_summary_fields(&summary(&repo).unwrap());
        assert_eq!(on_branch, vec!["branch", "0", "canary", &short, "0", "0"]);

        repo.set_head_detached(commit_id).unwrap();
        let detached = parse_summary_fields(&summary(&repo).unwrap());
        assert_eq!(detached, vec!["detached", "0", "", &short, "0", "0"]);

        let _ = fs::remove_dir_all(&dir);
    }
}
