import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { globSync, lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { checkSkillLinks } from "./skill-links.mjs";

const defaultRoot = path.resolve(import.meta.dirname, "../..");

function checkLink(root, file, target) {
  const fullPath = path.join(root, file);
  const symlink = lstatSync(fullPath).isSymbolicLink();
  // Git may check out symlinks as plain files on Windows.
  assert(symlink || process.platform === "win32", `${file} must be a relative symlink`);
  const text = symlink ? readlinkSync(fullPath) : readFileSync(fullPath, "utf8").trim();
  assert.equal(text.replaceAll("\\", "/"), target, `Point ${file} at ${target}`);
}

// The Skills CLI v2 hashes each sorted path, normalized byte length and file content.
function skillHash(dir) {
  const hash = createHash("sha256");
  const files = globSync("**/*", { cwd: dir, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => {
      assert(entry.isFile(), `Unexpected link in ${dir}`);
      const relative = path.relative(dir, path.join(entry.parentPath, entry.name));
      return Buffer.from(relative.split(path.sep).join("/"));
    })
    .sort(Buffer.compare);
  for (const file of files) {
    const bytes = readFileSync(path.join(dir, file.toString()));
    const content = bytes.includes(0)
      ? bytes
      : Buffer.from(bytes.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
    hash.update(file).update(`\0${content.length}\0`).update(content);
  }
  return hash.digest("hex");
}

export function runSkillChecks(root = defaultRoot) {
  const { version, skills } = JSON.parse(readFileSync(path.join(root, "skills-lock.json"), "utf8"));
  // Project sources live separately from pinned imports and pnpm-managed aliases.
  const project = readdirSync(path.join(root, "skills"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const guide = readFileSync(path.join(root, "AGENTS.md"), "utf8");
  const listed = Array.from(
    guide.matchAll(/\.\/skills\/(kipivo-[a-z0-9-]+)\/SKILL\.md/g),
    (match) => match[1],
  );
  assert.deepEqual(
    project,
    listed.sort(),
    "Keep project skill entries in AGENTS.md in sync with skills/",
  );

  // Only the kipivo- namespace belongs to this project. Ignore dependency aliases.
  for (const directory of [".agents/skills", ".claude/skills"]) {
    const aliases = readdirSync(path.join(root, directory)).filter((name) =>
      name.startsWith("kipivo-"),
    );
    assert.deepEqual(
      aliases.sort(),
      project,
      `Keep project aliases in ${directory} in sync with skills/`,
    );
  }

  assert.equal(version, 2, "Expected a version 2 skills lockfile");
  checkLink(root, ".cursor/skills", "../.agents/skills");
  // Only check repository skills. pnpm installs additional dependency skills on supported systems.
  for (const name of [...project, ...Object.keys(skills)]) {
    assert.match(name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    const local = project.includes(name);
    const dir = path.join(root, local ? "skills" : ".agents/skills", name);
    const source = readFileSync(path.join(dir, "SKILL.md"), "utf8").replaceAll("\r\n", "\n");
    const header = source.match(/^---\n([\s\S]+?)\n---\n/)?.[1] ?? "";
    const frontmatter = parseYaml(header) ?? {};
    assert.equal(frontmatter.name, name, `Check the skill name in ${name}/SKILL.md`);
    assert(
      typeof frontmatter.description === "string" && frontmatter.description.trim().length > 0,
      `Describe when to use ${name}`,
    );
    checkLink(root, `.claude/skills/${name}`, `../../.agents/skills/${name}`);

    if (local) {
      checkLink(root, `.agents/skills/${name}`, `../../skills/${name}`);
      checkSkillLinks(dir);
      assert(!skills[name], `Track ${name} directly in Git`);
      const metadata = parseYaml(readFileSync(path.join(dir, "agents/openai.yaml"), "utf8")) ?? {};
      const defaultPrompt = metadata.interface?.default_prompt;
      assert(
        typeof defaultPrompt === "string" && defaultPrompt.includes(`$${name}`),
        `Use $${name} in the skill's default prompt`,
      );
      continue;
    }
    const pin = skills[name];
    assert.equal(pin.sourceType, "github");
    assert.match(pin.source, /^[\w.-]+\/[\w.-]+$/);
    assert.match(pin.commit, /^[a-f0-9]{40}$/);
    assert.match(pin.skillPath, /^skills\/[\w.-]+\/SKILL\.md$/);
    assert.equal(
      skillHash(dir),
      pin.computedHash,
      `Restore the pinned contents of ${name} or update its lock entry`,
    );
  }
  console.log("Skill checks passed.");
}

if (import.meta.main) {
  runSkillChecks();
}
