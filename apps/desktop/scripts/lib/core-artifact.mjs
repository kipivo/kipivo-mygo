import { isAbsolute } from "node:path";

export function coreExecutable(messages) {
  const matches = [];
  for (const line of messages.split("\n")) {
    if (!line.trim()) continue;
    const event = JSON.parse(line);
    if (
      event.reason === "compiler-artifact" &&
      event.target?.name === "kipivo-core" &&
      event.target.kind?.includes("bin") &&
      !event.profile?.test &&
      event.executable
    ) {
      matches.push(event.executable);
    }
  }
  if (matches.length !== 1 || !isAbsolute(matches[0])) {
    throw new Error("Cargo must report exactly one absolute kipivo-core executable path");
  }
  return matches[0];
}
