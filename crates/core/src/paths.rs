use std::fs;
use std::path::{Component, Path, PathBuf};

pub const MAX_FILE_BYTES: u64 = 1024 * 1024;

pub fn is_blocked_name(name: &str) -> bool {
    if cfg!(windows) && (name.contains(':') || name.ends_with(['.', ' '])) {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "." | ".."
            | ".git"
            | ".pi"
            | ".codex"
            | ".agents"
            | ".kipivo"
            | ".kipivo-dev"
            | ".kipivo-mygo"
            | ".env"
            | ".ssh"
            | ".aws"
            | ".npmrc"
            | ".netrc"
            | ".pgpass"
            | "id_rsa"
            | "id_ed25519"
            | "id_ecdsa"
            | "id_dsa"
            | "node_modules"
            | "target"
            | "dist"
            | ".output"
            | ".nitro"
            | ".cache"
            | ".turbo"
    ) {
        return true;
    }
    if lower.starts_with(".env.") {
        return true;
    }
    if let Some((_, ext)) = lower.rsplit_once('.')
        && matches!(ext, "pem" | "key" | "p12" | "pfx" | "kdbx")
    {
        return true;
    }
    false
}

pub fn is_sensitive_root_component(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        ".git"
            | ".pi"
            | ".codex"
            | ".agents"
            | ".kipivo"
            | ".kipivo-dev"
            | ".kipivo-mygo"
            | ".env"
            | ".ssh"
            | ".aws"
    ) || lower.starts_with(".env.")
}

pub fn validate_no_control(value: &str) -> Result<(), String> {
    if value.bytes().any(|b| b == 0 || b == b'\r' || b == b'\n') {
        return Err("path contains control characters".to_string());
    }
    Ok(())
}

pub fn canonical_root(raw: &str) -> Result<PathBuf, String> {
    validate_no_control(raw)?;
    let path = Path::new(raw);
    if !path.is_absolute() {
        return Err("root must be an absolute path".to_string());
    }
    let root = fs::canonicalize(path).map_err(|_| "root directory unavailable".to_string())?;
    if root.parent().is_none() {
        return Err("root cannot be filesystem root".to_string());
    }
    if !root.is_dir() {
        return Err("root must be a directory".to_string());
    }
    for comp in root.components() {
        if let Component::Normal(part) = comp
            && let Some(text) = part.to_str()
            && is_sensitive_root_component(text)
        {
            return Err("root overlaps a sensitive directory".to_string());
        }
    }
    Ok(root)
}

pub fn resolve_inside_dir(root: &Path, raw: &str) -> Result<PathBuf, String> {
    validate_no_control(raw)?;
    let candidate = if Path::new(raw).is_absolute() {
        PathBuf::from(raw)
    } else {
        root.join(raw)
    };
    let resolved =
        fs::canonicalize(&candidate).map_err(|_| "directory does not exist".to_string())?;
    if !resolved.is_dir() {
        return Err("path is not a directory".to_string());
    }
    if !resolved.starts_with(root) {
        return Err("directory escapes project root".to_string());
    }
    Ok(resolved)
}

pub fn resolve_source_file(root: &Path, rel: &str) -> Result<PathBuf, String> {
    validate_no_control(rel)?;
    if rel.is_empty() || rel.len() > 1024 {
        return Err("invalid relative path".to_string());
    }
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        return Err("path must be relative to project root".to_string());
    }
    let mut current = root.to_path_buf();
    let mut depth = 0usize;
    for comp in rel_path.components() {
        match comp {
            Component::CurDir => continue,
            Component::Normal(part) => {
                let text = part
                    .to_str()
                    .ok_or_else(|| "non-utf8 path segment".to_string())?;
                if text.is_empty() || is_blocked_name(text) {
                    return Err("path is restricted".to_string());
                }
                current.push(part);
                let meta = fs::symlink_metadata(&current)
                    .map_err(|_| "file does not exist".to_string())?;
                if meta.file_type().is_symlink() {
                    return Err("symlinks are not allowed".to_string());
                }
                depth += 1;
            }
            _ => return Err("path traversal is not allowed".to_string()),
        }
    }
    if depth == 0 {
        return Err("path must point to a file".to_string());
    }
    let canonical =
        fs::canonicalize(&current).map_err(|_| "file could not be resolved".to_string())?;
    if !canonical.starts_with(root) {
        return Err("file escapes project root".to_string());
    }
    let meta = fs::metadata(&canonical).map_err(|_| "file metadata unavailable".to_string())?;
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return Err("file is not a supported regular file".to_string());
    }
    Ok(canonical)
}
