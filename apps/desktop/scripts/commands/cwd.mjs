import { resolve } from "node:path";
import { defineCommand } from "citty";

export const desktopRoot = resolve(import.meta.dirname, "../..");

export async function withDesktopCwd(fn) {
  const previous = process.cwd();
  if (resolve(previous) !== desktopRoot) process.chdir(desktopRoot);
  try {
    return await fn();
  } finally {
    if (resolve(process.cwd()) !== resolve(previous)) process.chdir(previous);
  }
}

export function defineDesktopCommand(config) {
  const { run, ...rest } = config;
  return defineCommand({
    ...rest,
    ...(run ? { run: (ctx) => withDesktopCwd(() => run(ctx)) } : {}),
  });
}
