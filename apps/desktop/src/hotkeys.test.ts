import { formatForDisplay, matchesKeyboardEvent } from "@tanstack/react-hotkeys";
import { expect, test } from "vitest";
import { desktopHotkeys } from "./hotkeys.js";

function keyEvent(init: {
  key: string;
  code: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
}) {
  return {
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    ...init,
  } as unknown as KeyboardEvent;
}

test("workspace hotkeys match non-Latin keyboard layouts and Chinese IME punctuation", () => {
  // Russian keyboard layout produces Cyrillic characters in event.key while event.code stays physical.
  expect(
    matchesKeyboardEvent(
      keyEvent({ key: "л", code: "KeyK", metaKey: true }),
      desktopHotkeys["chat.search"].defaultHotkey,
      "mac",
    ),
  ).toBe(true);
  expect(
    matchesKeyboardEvent(
      keyEvent({ key: "т", code: "KeyN", metaKey: true }),
      desktopHotkeys["chat.new"].defaultHotkey,
      "mac",
    ),
  ).toBe(true);
  expect(
    matchesKeyboardEvent(
      keyEvent({ key: "щ", code: "KeyO", metaKey: true }),
      desktopHotkeys["project.open"].defaultHotkey,
      "mac",
    ),
  ).toBe(true);
  // Chinese IME produces full-width comma "，" while event.code is Comma.
  expect(
    matchesKeyboardEvent(
      keyEvent({ key: "，", code: "Comma", metaKey: true }),
      desktopHotkeys["settings.open"].defaultHotkey,
      "mac",
    ),
  ).toBe(true);
});

test("terminal toggle uses physical Backquote across non-US layouts and formats cleanly", () => {
  expect(
    matchesKeyboardEvent(
      keyEvent({ key: "·", code: "Backquote", ctrlKey: true }),
      desktopHotkeys["terminal.toggle"].defaultHotkey,
      "mac",
    ),
  ).toBe(true);
  expect(
    matchesKeyboardEvent(
      keyEvent({ key: "§", code: "Backquote", ctrlKey: true }),
      desktopHotkeys["terminal.toggle"].defaultHotkey,
      "mac",
    ),
  ).toBe(true);
  expect(formatForDisplay(desktopHotkeys["chat.new"].defaultHotkey, { platform: "mac" })).toBe(
    "⌘ N",
  );
  expect(formatForDisplay(desktopHotkeys["chat.search"].defaultHotkey, { platform: "mac" })).toBe(
    "⌘ K",
  );
  expect(
    formatForDisplay(desktopHotkeys["terminal.toggle"].defaultHotkey, { platform: "mac" }),
  ).toBe("⌃ `");
});
