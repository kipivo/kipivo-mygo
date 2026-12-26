import { describe, expect, it } from "vitest";
import { changeKind } from "./changes.js";

describe("changeKind", () => {
  it("distinguishes task outputs ignored by Git from untracked files", () => {
    expect(changeKind({ index: "?", work: "?", ignoredOutput: true })).toBe("ignored");
  });

  it("uses plain language for new files", () => {
    expect(changeKind({ index: "?", work: "?" })).toBe("added");
  });

  it("recognizes deletions in either Git column", () => {
    expect(changeKind({ index: "D", work: " " })).toBe("deleted");
    expect(changeKind({ index: " ", work: "D" })).toBe("deleted");
  });

  it("keeps all other states as changed", () => {
    expect(changeKind({ index: "M", work: " " })).toBe("modified");
    expect(changeKind({ index: "M", work: "M" })).toBe("modified");
  });
});
