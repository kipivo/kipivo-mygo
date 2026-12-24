import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
import path from "node:path";

// Follow only this skill's guides. Check that links into the rest of the repo
// exist without walking unrelated documentation or third-party skills.
export function checkSkillLinks(dir) {
  const guides = new Set(globSync("references/**/*.md", { cwd: dir }));
  const pending = ["SKILL.md"];
  while (pending.length) {
    const file = pending.pop();
    const source = readFileSync(path.join(dir, file), "utf8");
    for (const [, link] of source.matchAll(/\]\(([^)]+)\)/g)) {
      const [relative] = link.split("#");
      if (!relative || /^[a-z][a-z\d+.-]*:/i.test(relative)) continue;
      const target = path.join(path.dirname(file), relative);
      assert(
        existsSync(path.join(dir, target)),
        `${path.basename(dir)}/${file} links to missing ${relative}`,
      );
      if (guides.delete(target)) pending.push(target);
    }
  }
  assert(!guides.size, `Unreachable guides in ${path.basename(dir)}: ${[...guides].join(", ")}`);
}
