import { existsSync, globSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const defaultRoot = path.resolve(import.meta.dirname, "../..");

export function slugifyHeading(heading) {
  return heading
    .toLowerCase()
    .replace(/[`*_~]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

function collectHeadingSlugs(filePath) {
  const slugs = new Set();
  const counts = new Map();
  let inFence = false;
  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    if (/^(`{3,}|~{3,})/.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = line.match(/^#{1,6}\s+(.+?)\s*#*$/);
    if (!match) continue;
    const base = slugifyHeading(match[1]);
    if (!base) continue;
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    slugs.add(seen === 0 ? base : `${base}-${seen}`);
  }
  return slugs;
}

function stripFencedCodeBlocks(markdown) {
  const lines = [];
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^(`{3,}|~{3,})/.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) lines.push(line);
  }
  return lines.join("\n");
}

export function collectMarkdownFiles(root = defaultRoot) {
  const candidates = [
    "README.md",
    "ARCHITECTURE.md",
    "AGENTS.md",
    "apps/web/PRODUCT.md",
    ...globSync("docs/**/*.md", { cwd: root }),
    ...globSync("skills/**/*.md", { cwd: root }),
  ];
  return [...new Set(candidates.map((file) => file.replaceAll("\\", "/")))].filter((file) =>
    existsSync(path.join(root, file)),
  );
}

export function checkDocLinks(root = defaultRoot) {
  const files = collectMarkdownFiles(root);
  const headingCache = new Map();
  const errors = [];

  function headingsFor(absPath) {
    let cached = headingCache.get(absPath);
    if (!cached) {
      cached = collectHeadingSlugs(absPath);
      headingCache.set(absPath, cached);
    }
    return cached;
  }

  for (const relative of files) {
    const absFile = path.join(root, relative);
    const body = stripFencedCodeBlocks(readFileSync(absFile, "utf8"));
    for (const match of body.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const raw = match[1];
      if (!raw || /^(?:https?:|mailto:|tel:|data:)/i.test(raw)) continue;
      const [rawPath, anchor] = raw.split("#", 2);
      const targetPath = rawPath ? path.resolve(path.dirname(absFile), rawPath) : absFile;
      if (!existsSync(targetPath)) {
        errors.push(`${relative}: broken relative link "${raw}"`);
        continue;
      }
      if (anchor && statSync(targetPath).isFile() && targetPath.endsWith(".md")) {
        const slugs = headingsFor(targetPath);
        if (!slugs.has(decodeURIComponent(anchor).toLowerCase())) {
          errors.push(`${relative}: missing heading anchor "#${anchor}" in "${raw}"`);
        }
      }
    }
  }
  return errors;
}

export function runDocLinkChecks(root = defaultRoot) {
  const errors = checkDocLinks(root);
  if (errors.length > 0) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
    return false;
  }
  console.log("Documentation link checks passed.");
  return true;
}
