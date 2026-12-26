import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import {
  isModelApi,
  isReasoningEffort,
  ModelApi,
  ReasoningEffort,
  validateModel,
  type ModelConfig,
} from "./config.js";
import { SecretVault } from "./masking.js";

type Profile = ModelConfig & { id: string; name: string };

export type PublicProfile = Omit<Profile, "apiKey"> & { hasKey: boolean };
export type ProbeResult = { ok: true; latencyMs: number };

const maxProfiles = 32;
const maxFallbacks = 3;
const staleLockMs = 10_000;
const lockDeadlineMs = 5_000;
const probeTimeoutMs = 15_000;
const profileUuidRe = /^[0-9a-f-]{36}$/;

function record(input: unknown): input is Record<string, unknown> {
  return !!input && typeof input === "object" && !Array.isArray(input);
}

function parseApiProtocol(value: unknown): ModelApi {
  if (value == null || value === "") {
    return ModelApi.OpenAICompletions;
  }
  if (isModelApi(value)) {
    return value;
  }
  throw new Error();
}

function parseReasoningEffort(value: unknown): ReasoningEffort {
  if (value == null || value === "") return ReasoningEffort.Off;
  if (isReasoningEffort(value)) return value;
  throw new Error();
}

function parseFallbackIds(value: unknown): string[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > maxFallbacks) throw new Error();
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string" || !profileUuidRe.test(entry) || seen.has(entry)) {
      throw new Error();
    }
    seen.add(entry);
  }
  return [...seen];
}

function toPublicProfiles(profiles: Profile[]): PublicProfile[] {
  return profiles.map(({ apiKey, ...profile }) => ({ ...profile, hasKey: !!apiKey }));
}

function parse(input: unknown, previous?: Profile) {
  if (!record(input)) throw new Error();
  const { model, name, baseUrl, contextWindow, apiKey, api, reasoningEffort, fallbackIds } = input;
  if (
    typeof model !== "string" ||
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 64 ||
    typeof baseUrl !== "string" ||
    baseUrl.length > 512 ||
    typeof contextWindow !== "number" ||
    (apiKey != null && typeof apiKey !== "string") ||
    (api != null && typeof api !== "string") ||
    (reasoningEffort != null && typeof reasoningEffort !== "string")
  )
    throw new Error();
  const endpoint = baseUrl.trim().replace(/\/+$/, "");
  // A changed destination must never inherit a saved credential.
  const key = apiKey?.trim() || (previous?.baseUrl === endpoint ? previous.apiKey : "");
  const parsedFallbacks = parseFallbackIds(fallbackIds ?? previous?.fallbackIds);
  const config: ModelConfig = {
    model: model.trim(),
    baseUrl: endpoint,
    contextWindow,
    apiKey: key,
    api: parseApiProtocol(api),
    reasoningEffort: parseReasoningEffort(reasoningEffort),
    ...(parsedFallbacks.length > 0 ? { fallbackIds: parsedFallbacks } : {}),
  };
  validateModel(config);
  return { name: name.trim(), ...config };
}

async function checked(path: string, file: boolean) {
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return;
    throw error;
  });
  if (!info) return false;
  if (file ? !info.isFile() || info.nlink !== 1 || info.size > 512 * 1024 : !info.isDirectory())
    throw new Error();
  if (process.geteuid && (info.uid !== process.geteuid() || info.mode & (file ? 0o077 : 0o022)))
    throw new Error();
  return true;
}

async function load(root: string): Promise<Profile[]> {
  if (!isAbsolute(root)) throw new Error();
  const path = join(root, "providers.json");
  if (!(await checked(root, false)) || !(await checked(path, true))) return [];
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const data: unknown = JSON.parse(await file.readFile("utf8"));
    if (!Array.isArray(data) || data.length > maxProfiles) throw new Error();
    return data.map((item: unknown) => {
      if (!record(item) || typeof item.id !== "string" || !profileUuidRe.test(item.id))
        throw new Error();
      return { ...parse(item), id: item.id };
    });
  } finally {
    await file.close();
  }
}

// A live worker must not follow a replacement endpoint, reuse a removed
// credential or silently pick up a different fallback for an old transcript.
async function selection(root: string, id: string, background: boolean) {
  const profiles = await load(root);
  const selected = profiles.find((entry) => entry.id === id);
  if (!selected) throw new Error("Unknown provider");
  // Background consent covers only the selected profile, never its backups.
  const primary = background ? { ...selected, fallbackIds: undefined } : selected;
  const fallbacks = (primary.fallbackIds ?? []).map((target) => {
    const candidate = profiles.find((entry) => entry.id === target);
    if (!candidate || candidate === selected) throw new Error("Invalid fallback");
    return candidate;
  });
  return { primary, fallbacks };
}

export async function connectionFor(
  root: string,
  id: string,
  options: { background?: boolean } = {},
) {
  const background = options.background === true;
  const approved = await selection(root, id, background);
  const { configure } = await import("./model.js");
  const vault = new SecretVault();
  const fallbacks = approved.fallbacks.map((candidate) => configure(candidate, { vault }));
  return {
    ...configure(approved.primary, { vault, fallbacks }),
    async isCurrent() {
      try {
        return isDeepStrictEqual(approved, await selection(root, id, background));
      } catch {
        return false;
      }
    },
  };
}

async function ensureRoot(root: string) {
  if (await checked(root, false)) return;
  await mkdir(root, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  if (!(await checked(root, false))) throw new Error();
}

async function lockProviders(root: string) {
  await ensureRoot(root);
  const path = join(root, ".providers.lock");
  const create = async () => {
    try {
      await writeFile(path, "", { flag: "wx", mode: 0o600 });
      return () => unlink(path).catch(() => {});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      return undefined;
    }
  };
  const deadline = Date.now() + lockDeadlineMs;
  let wait = 10;
  for (;;) {
    const lock = await create();
    if (lock) return lock;
    const info = await lstat(path).catch(() => undefined);
    if (info && !info.isFile()) throw new Error();
    if (info && Date.now() - info.mtimeMs > staleLockMs) {
      await unlink(path).catch(() => {});
      continue;
    }
    if (Date.now() > deadline) break;
    await delay(wait + Math.floor(Math.random() * wait));
    wait = Math.min(wait * 2, 80);
  }
  throw new Error("Providers store busy");
}

async function probeProvider(root: string, action: Record<string, unknown>): Promise<ProbeResult> {
  const profiles = isAbsolute(root) ? await load(root) : [];
  const previous =
    typeof action.id === "string" && action.id
      ? profiles.find((entry) => entry.id === action.id)
      : undefined;
  if (action.id != null && action.id !== "" && !previous) throw new Error();
  const candidate = parse(
    {
      ...action,
      fallbackIds: [],
      name: typeof action.name === "string" && action.name.trim() ? action.name : "probe",
    },
    previous,
  );
  const { configure } = await import("./model.js");
  return await configure(candidate).probe(AbortSignal.timeout(probeTimeoutMs));
}

async function writeProfilesAtomically(root: string, profiles: Profile[]) {
  const temporary = join(root, ".providers-" + randomUUID());
  await writeFile(temporary, JSON.stringify(profiles), { mode: 0o600, flag: "wx" });
  try {
    await rename(temporary, join(root, "providers.json"));
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

function rewriteReferences(
  profiles: Profile[],
  oldId: string,
  replacementId: string | undefined,
): Profile[] {
  return profiles.map((entry) => {
    if (!entry.fallbackIds?.includes(oldId)) return entry;
    const updated = entry.fallbackIds.flatMap((id) => {
      if (id !== oldId) return [id];
      return replacementId &&
        replacementId !== entry.id &&
        !entry.fallbackIds?.includes(replacementId)
        ? [replacementId]
        : [];
    });
    if (updated.length > 0) return { ...entry, fallbackIds: updated };
    const { fallbackIds: _omitted, ...rest } = entry;
    return rest;
  });
}

export async function settings(
  root: string,
  action: { type: "test" } & Record<string, unknown>,
): Promise<ProbeResult>;
export async function settings(root: string, action: unknown): Promise<PublicProfile[]>;
export async function settings(
  root: string,
  action: unknown,
): Promise<PublicProfile[] | ProbeResult> {
  if (!record(action)) throw new Error();
  if (action.type === "list") return toPublicProfiles(await load(root));
  if (action.type === "test") return probeProvider(root, action);
  if (!isAbsolute(root)) throw new Error();

  const unlock = await lockProviders(root);
  try {
    let profiles = await load(root);
    const previous = profiles.find((entry) => entry.id === action.id);
    if (action.id != null && !previous) throw new Error();
    profiles = profiles.filter((entry) => entry !== previous);
    if (action.type === "save") {
      if (profiles.length >= maxProfiles) throw new Error();
      const parsed = parse(action, previous);
      const validTargets = new Set(profiles.map((entry) => entry.id));
      if (parsed.fallbackIds?.some((target) => !validTargets.has(target))) {
        throw new Error();
      }
      // Rotating the id also invalidates any cached selection after an edit.
      const nextId = randomUUID();
      if (previous) {
        const remapTo = previous.baseUrl === parsed.baseUrl ? nextId : undefined;
        profiles = rewriteReferences(profiles, previous.id, remapTo);
      }
      profiles.unshift({ id: nextId, ...parsed });
    } else if (action.type === "remove" && previous) {
      profiles = rewriteReferences(profiles, previous.id, undefined);
    } else {
      throw new Error();
    }
    await writeProfilesAtomically(root, profiles);
    return toPublicProfiles(profiles);
  } finally {
    await unlock();
  }
}
