use std::fmt::Write as _;
use std::fs;
use std::path::Path;

use ignore::WalkBuilder;
use tree_sitter::{Language, Node, Parser};

use crate::paths::{
    MAX_FILE_BYTES, canonical_root, is_blocked_name, resolve_inside_dir, resolve_source_file,
};

pub const DEFAULT_MAX_BYTES: usize = 8192;
pub const DEFAULT_MAX_FILES: usize = 60;

#[derive(Clone, Copy)]
enum Lang {
    TypeScript,
    Tsx,
    JavaScript,
    Go,
    Rust,
    Python,
}

impl Lang {
    fn from_path(path: &Path) -> Option<Self> {
        let ext = path.extension()?.to_str()?.to_ascii_lowercase();
        match ext.as_str() {
            "ts" | "mts" | "cts" => Some(Self::TypeScript),
            "tsx" => Some(Self::Tsx),
            "js" | "mjs" | "cjs" | "jsx" => Some(Self::JavaScript),
            "go" => Some(Self::Go),
            "rs" => Some(Self::Rust),
            "py" => Some(Self::Python),
            _ => None,
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::TypeScript => "typescript",
            Self::Tsx => "tsx",
            Self::JavaScript => "javascript",
            Self::Go => "go",
            Self::Rust => "rust",
            Self::Python => "python",
        }
    }

    fn grammar(self) -> Language {
        match self {
            Self::TypeScript => tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(),
            Self::Tsx => tree_sitter_typescript::LANGUAGE_TSX.into(),
            Self::JavaScript => tree_sitter_javascript::LANGUAGE.into(),
            Self::Go => tree_sitter_go::LANGUAGE.into(),
            Self::Rust => tree_sitter_rust::LANGUAGE.into(),
            Self::Python => tree_sitter_python::LANGUAGE.into(),
        }
    }
}

struct Symbol {
    depth: usize,
    start_line: usize,
    end_line: usize,
    summary: String,
}

fn first_signature_line(source: &str, node: Node) -> String {
    let raw = node.utf8_text(source.as_bytes()).unwrap_or("");
    let mut header = String::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if !header.is_empty() {
            header.push(' ');
        }
        header.push_str(trimmed);
        if header.contains('{')
            || header.ends_with(':')
            || header.ends_with(';')
            || header.len() >= 110
        {
            break;
        }
    }
    if let Some(pos) = header.find('{') {
        header.truncate(pos);
    }
    let clean = header.trim().trim_end_matches(':').trim();
    truncate_chars(clean, 110)
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max_chars.saturating_sub(3)).collect();
    out.push_str("...");
    out
}

fn push_symbol(
    out: &mut Vec<Symbol>,
    depth: usize,
    node: Node,
    source: &str,
    prefix: Option<&str>,
) {
    let start_line = node.start_position().row + 1;
    let end_line = node.end_position().row + 1;
    let sig = first_signature_line(source, node);
    if sig.is_empty() {
        return;
    }
    let summary = match prefix {
        Some(p) if !sig.starts_with(p) => format!("{p} {sig}"),
        _ => sig,
    };
    out.push(Symbol {
        depth,
        start_line,
        end_line,
        summary,
    });
}

fn is_callable_var(node: Node) -> bool {
    let mut cursor = node.walk();
    for child in node.named_children(&mut cursor) {
        if child.kind() == "variable_declarator"
            && let Some(val) = child.child_by_field_name("value")
            && matches!(
                val.kind(),
                "arrow_function" | "function_expression" | "class"
            )
        {
            return true;
        }
    }
    false
}

fn collect_ts_js(node: Node, source: &str, depth: usize, exported: bool, out: &mut Vec<Symbol>) {
    let mut cursor = node.walk();
    for child in node.named_children(&mut cursor) {
        match child.kind() {
            "export_statement" => {
                collect_ts_js(child, source, depth, true, out);
            }
            "function_declaration" | "generator_function_declaration" => {
                push_symbol(
                    out,
                    depth,
                    child,
                    source,
                    if exported { Some("export") } else { None },
                );
            }
            "interface_declaration" | "type_alias_declaration" | "enum_declaration" => {
                push_symbol(
                    out,
                    depth,
                    child,
                    source,
                    if exported { Some("export") } else { None },
                );
            }
            "class_declaration" | "abstract_class_declaration" => {
                push_symbol(
                    out,
                    depth,
                    child,
                    source,
                    if exported { Some("export") } else { None },
                );
                if let Some(body) = child.child_by_field_name("body") {
                    collect_ts_js(body, source, depth + 1, false, out);
                }
            }
            "method_definition" => {
                push_symbol(out, depth, child, source, None);
            }
            "lexical_declaration" | "variable_declaration"
                if exported || is_callable_var(child) =>
            {
                push_symbol(
                    out,
                    depth,
                    child,
                    source,
                    if exported { Some("export") } else { None },
                );
            }
            _ => {}
        }
    }
}

fn collect_go(node: Node, source: &str, out: &mut Vec<Symbol>) {
    let mut cursor = node.walk();
    for child in node.named_children(&mut cursor) {
        match child.kind() {
            "function_declaration" | "method_declaration" => {
                push_symbol(out, 0, child, source, None);
            }
            "type_declaration" => {
                let mut inner = child.walk();
                for spec in child.named_children(&mut inner) {
                    if spec.kind() == "type_spec" {
                        push_symbol(out, 0, spec, source, Some("type"));
                    }
                }
            }
            _ => {}
        }
    }
}

fn collect_rust(node: Node, source: &str, depth: usize, out: &mut Vec<Symbol>) {
    let mut cursor = node.walk();
    for child in node.named_children(&mut cursor) {
        match child.kind() {
            "function_item" | "struct_item" | "enum_item" | "trait_item" | "type_item"
            | "const_item" | "static_item" => {
                push_symbol(out, depth, child, source, None);
            }
            "mod_item" => {
                push_symbol(out, depth, child, source, None);
                if let Some(body) = child.child_by_field_name("body") {
                    collect_rust(body, source, depth + 1, out);
                }
            }
            "impl_item" => {
                push_symbol(out, depth, child, source, None);
                if let Some(body) = child.child_by_field_name("body") {
                    collect_rust(body, source, depth + 1, out);
                }
            }
            _ => {}
        }
    }
}

fn collect_python(node: Node, source: &str, depth: usize, out: &mut Vec<Symbol>) {
    let mut cursor = node.walk();
    for child in node.named_children(&mut cursor) {
        match child.kind() {
            "decorated_definition" => {
                collect_python(child, source, depth, out);
            }
            "function_definition" => {
                push_symbol(out, depth, child, source, None);
            }
            "class_definition" => {
                push_symbol(out, depth, child, source, None);
                if let Some(body) = child.child_by_field_name("body") {
                    collect_python(body, source, depth + 1, out);
                }
            }
            _ => {}
        }
    }
}

fn extract_symbols(path: &Path, source: &str) -> Result<(Lang, Vec<Symbol>), String> {
    let lang = Lang::from_path(path).ok_or_else(|| "unsupported source language".to_string())?;
    let mut parser = Parser::new();
    parser
        .set_language(&lang.grammar())
        .map_err(|_| "failed to load parser grammar".to_string())?;
    let tree = parser
        .parse(source, None)
        .ok_or_else(|| "failed to parse source file".to_string())?;
    let root = tree.root_node();
    let mut symbols = Vec::new();
    match lang {
        Lang::TypeScript | Lang::Tsx | Lang::JavaScript => {
            collect_ts_js(root, source, 0, false, &mut symbols)
        }
        Lang::Go => collect_go(root, source, &mut symbols),
        Lang::Rust => collect_rust(root, source, 0, &mut symbols),
        Lang::Python => collect_python(root, source, 0, &mut symbols),
    }
    Ok((lang, symbols))
}

fn read_utf8_file(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|_| "failed to read file".to_string())?;
    if bytes.len() as u64 > MAX_FILE_BYTES || bytes.contains(&0) {
        return Err("file is binary or too large".to_string());
    }
    String::from_utf8(bytes).map_err(|_| "file is not valid utf-8".to_string())
}

pub fn run_outline(args: &[String]) -> Result<String, String> {
    let mut root_raw: Option<String> = None;
    let mut target_raw: Option<String> = None;
    let mut max_bytes = DEFAULT_MAX_BYTES;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--root" => {
                i += 1;
                root_raw = Some(
                    args.get(i)
                        .ok_or_else(|| "missing value for --root".to_string())?
                        .clone(),
                );
            }
            "--max-bytes" => {
                i += 1;
                max_bytes = args
                    .get(i)
                    .ok_or_else(|| "missing value for --max-bytes".to_string())?
                    .parse::<usize>()
                    .map_err(|_| "invalid --max-bytes".to_string())?
                    .clamp(512, 65536);
            }
            flag if flag.starts_with('-') => return Err(format!("unknown outline flag: {flag}")),
            value => {
                if target_raw.is_some() {
                    return Err("outline accepts exactly one file path".to_string());
                }
                target_raw = Some(value.to_string());
            }
        }
        i += 1;
    }

    let root = canonical_root(
        root_raw
            .as_deref()
            .ok_or_else(|| "missing required --root".to_string())?,
    )?;
    let rel = target_raw.ok_or_else(|| "missing target relative file path".to_string())?;
    let file = resolve_source_file(&root, &rel)?;
    let source = read_utf8_file(&file)?;
    let line_count = source.lines().count();
    let (lang, symbols) = extract_symbols(&file, &source)?;
    let display_rel = file
        .strip_prefix(&root)
        .unwrap_or(&file)
        .to_string_lossy()
        .replace('\\', "/");

    let mut out = format!("{display_rel} ({}, {line_count} lines)\n", lang.label());
    if symbols.is_empty() {
        out.push_str("(no top-level symbols)\n");
        return Ok(out);
    }

    let mut truncated = false;
    for sym in symbols {
        let indent = "  ".repeat(sym.depth);
        let range = if sym.start_line == sym.end_line {
            format!("L{}", sym.start_line)
        } else {
            format!("L{}-{}", sym.start_line, sym.end_line)
        };
        let line = format!("{indent}{range:<10} {}\n", sym.summary);
        if out.len() + line.len() + 16 > max_bytes {
            truncated = true;
            break;
        }
        out.push_str(&line);
    }
    if truncated {
        out.push_str("[truncated]\n");
    }
    Ok(out)
}

pub fn run_map(args: &[String]) -> Result<String, String> {
    let mut root_raw: Option<String> = None;
    let mut subdir_raw: Option<String> = None;
    let mut max_files = DEFAULT_MAX_FILES;
    let mut max_bytes = DEFAULT_MAX_BYTES;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--root" => {
                i += 1;
                root_raw = Some(
                    args.get(i)
                        .ok_or_else(|| "missing value for --root".to_string())?
                        .clone(),
                );
            }
            "--path" => {
                i += 1;
                subdir_raw = Some(
                    args.get(i)
                        .ok_or_else(|| "missing value for --path".to_string())?
                        .clone(),
                );
            }
            "--max-files" => {
                i += 1;
                max_files = args
                    .get(i)
                    .ok_or_else(|| "missing value for --max-files".to_string())?
                    .parse::<usize>()
                    .map_err(|_| "invalid --max-files".to_string())?
                    .clamp(1, 200);
            }
            "--max-bytes" => {
                i += 1;
                max_bytes = args
                    .get(i)
                    .ok_or_else(|| "missing value for --max-bytes".to_string())?
                    .parse::<usize>()
                    .map_err(|_| "invalid --max-bytes".to_string())?
                    .clamp(512, 65536);
            }
            flag if flag.starts_with('-') => return Err(format!("unknown map flag: {flag}")),
            value => {
                if subdir_raw.is_some() {
                    return Err("map accepts at most one path".to_string());
                }
                subdir_raw = Some(value.to_string());
            }
        }
        i += 1;
    }

    let root = canonical_root(
        root_raw
            .as_deref()
            .ok_or_else(|| "missing required --root".to_string())?,
    )?;
    let start = match subdir_raw.as_deref() {
        Some(raw) if !raw.is_empty() && raw != "." => resolve_inside_dir(&root, raw)?,
        _ => root.clone(),
    };

    let mut candidates = Vec::new();
    let walker = WalkBuilder::new(&start)
        .hidden(true)
        .follow_links(false)
        .git_ignore(true)
        .git_global(false)
        .git_exclude(true)
        .require_git(false)
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            let Some(name) = entry.file_name().to_str() else {
                return false;
            };
            !is_blocked_name(name)
        })
        .build();

    for entry in walker.flatten() {
        if !entry.file_type().is_some_and(|ft| ft.is_file()) {
            continue;
        }
        let path = entry.path();
        if Lang::from_path(path).is_none() {
            continue;
        }
        if let Ok(meta) = entry.metadata()
            && meta.len() > MAX_FILE_BYTES
        {
            continue;
        }
        if let Ok(rel) = path.strip_prefix(&root) {
            candidates.push((rel.to_string_lossy().replace('\\', "/"), path.to_path_buf()));
        }
    }
    candidates.sort_by(|a, b| a.0.cmp(&b.0));

    let total_files = candidates.len();
    let mut out = String::new();
    let mut truncated = total_files > max_files;
    for (rel, path) in candidates.into_iter().take(max_files) {
        let Ok(source) = read_utf8_file(&path) else {
            continue;
        };
        let Ok((_, symbols)) = extract_symbols(&path, &source) else {
            continue;
        };
        if symbols.is_empty() {
            continue;
        }
        let mut block = format!("{rel}\n");
        for sym in symbols.into_iter().filter(|s| s.depth == 0).take(12) {
            let _ = writeln!(block, "  L{}: {}", sym.start_line, sym.summary);
        }
        if out.len() + block.len() + 32 > max_bytes {
            truncated = true;
            break;
        }
        out.push_str(&block);
    }

    if out.is_empty() {
        return Ok("(no supported source symbols found)\n".to_string());
    }
    if truncated {
        let _ = writeln!(out, "[truncated; {total_files} supported files scanned]");
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    fn temp_project(label: &str) -> std::path::PathBuf {
        let dir = env::temp_dir().join(format!(
            "kipivo-core-ast-{label}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        fs::canonicalize(dir).unwrap()
    }

    #[test]
    fn outlines_typescript_go_rust_and_python() {
        let root = temp_project("outline");
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(
            root.join("src/demo.ts"),
            "export interface User { id: string }\nexport class Store {\n  get(id: string) { return id; }\n}\nexport function greet(name: string) {\n  return name;\n}\n",
        )
        .unwrap();
        fs::write(
            root.join("src/main.go"),
            "package main\ntype Host struct{}\nfunc (h *Host) Open() error { return nil }\nfunc main() {}\n",
        )
        .unwrap();
        fs::write(
            root.join("src/lib.rs"),
            "pub struct Engine;\nimpl Engine {\n    pub fn run(&self) {}\n}\npub fn helper() -> usize { 1 }\n",
        )
        .unwrap();
        fs::write(
            root.join("src/app.py"),
            "class Runner:\n    def start(self):\n        pass\n\ndef main():\n    return 0\n",
        )
        .unwrap();

        let ts_out = run_outline(&[
            "--root".into(),
            root.to_string_lossy().into_owned(),
            "src/demo.ts".into(),
        ])
        .unwrap();
        assert!(ts_out.contains("interface User"), "{ts_out}");
        assert!(ts_out.contains("class Store"), "{ts_out}");
        assert!(ts_out.contains("get(id: string)"), "{ts_out}");
        assert!(ts_out.contains("function greet"), "{ts_out}");

        let go_out = run_outline(&[
            "--root".into(),
            root.to_string_lossy().into_owned(),
            "src/main.go".into(),
        ])
        .unwrap();
        assert!(go_out.contains("type Host"), "{go_out}");
        assert!(go_out.contains("func (h *Host) Open()"), "{go_out}");

        let rs_out = run_outline(&[
            "--root".into(),
            root.to_string_lossy().into_owned(),
            "src/lib.rs".into(),
        ])
        .unwrap();
        assert!(rs_out.contains("pub struct Engine"), "{rs_out}");
        assert!(rs_out.contains("pub fn run(&self)"), "{rs_out}");

        let py_out = run_outline(&[
            "--root".into(),
            root.to_string_lossy().into_owned(),
            "src/app.py".into(),
        ])
        .unwrap();
        assert!(py_out.contains("class Runner"), "{py_out}");
        assert!(py_out.contains("def start(self)"), "{py_out}");

        let map_out = run_map(&["--root".into(), root.to_string_lossy().into_owned()]).unwrap();
        assert!(map_out.contains("src/demo.ts"), "{map_out}");
        assert!(map_out.contains("src/main.go"), "{map_out}");
        assert!(map_out.contains("src/lib.rs"), "{map_out}");
        assert!(map_out.contains("src/app.py"), "{map_out}");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn blocks_sensitive_and_escaping_files() {
        let root = temp_project("restrict");
        fs::write(root.join(".env"), "export const SECRET = 1;\n").unwrap();
        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        fs::write(
            root.join("node_modules/pkg/index.ts"),
            "export function hidden() {}\n",
        )
        .unwrap();

        assert!(
            run_outline(&[
                "--root".into(),
                root.to_string_lossy().into_owned(),
                ".env".into()
            ])
            .is_err()
        );
        assert!(
            run_outline(&[
                "--root".into(),
                root.to_string_lossy().into_owned(),
                "../outside.ts".into()
            ])
            .is_err()
        );
        let map_out = run_map(&["--root".into(), root.to_string_lossy().into_owned()]).unwrap();
        assert!(!map_out.contains("hidden"), "{map_out}");

        let _ = fs::remove_dir_all(&root);
    }
}
