import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "vitest";
import { checkDocLinks } from "./doc-links.mjs";

const repoRoot = path.resolve(import.meta.dirname, "../..");

test("repository documentation and project skills contain no broken links or heading anchors", () => {
  assert.deepEqual(checkDocLinks(repoRoot), []);
});

test("detects missing relative files and missing markdown heading anchors while ignoring code fences", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "kipivo-docs-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "docs"), { recursive: true });
  writeFileSync(
    path.join(root, "README.md"),
    [
      "# Title",
      "",
      "Valid [guide](docs/guide.md#setup-steps) and self [top](#title).",
      "Missing file [gone](docs/missing.md).",
      "Missing anchor [bad](docs/guide.md#wrong-section).",
      "```md",
      "[ignored-in-code](docs/does-not-exist.md#nope)",
      "```",
    ].join("\n"),
  );
  writeFileSync(path.join(root, "docs/guide.md"), "# Guide\n\n## Setup steps\n");

  const errors = checkDocLinks(root);
  assert.equal(errors.length, 2);
  assert(errors.some((e) => e.includes('broken relative link "docs/missing.md"')));
  assert(errors.some((e) => e.includes('missing heading anchor "#wrong-section"')));
});
