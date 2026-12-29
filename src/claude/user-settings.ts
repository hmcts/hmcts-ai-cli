import { resolve } from "node:path";
import type { Fs } from "../system/fs.js";
import { REGISTRATION_HOOK_OVERRIDE_WARNING } from "./hooks.js";
import type { Settings } from "./settings.js";

export const SETTINGS_FLAG = "--settings";

const INLINE_PREFIX = `${SETTINGS_FLAG}=`;

const END_OF_OPTIONS = "--";

const PER_ENTRY_KEYS = ["enabledPlugins", "extraKnownMarketplaces"];

export const API_KEY_HELPER_OVERRIDE_WARNING =
  "your --settings replaces the apiKeyHelper hai generated for the ai-gateway route, so the Entra token will stop being refreshed and the session will start failing authentication a few minutes in";

/**
 * claude's `--settings` is last-wins rather than merged, so a user-supplied one has to come
 * out of the forwarded argv and be merged in. Everything after a bare `--` is prompt text.
 */
export function extractUserSettings(argv: string[]): { argv: string[]; value?: string } {
  const kept: string[] = [];
  let value: string | undefined;
  let awaitingValue = false;
  for (const [index, arg] of argv.entries()) {
    if (awaitingValue) {
      value = arg;
      awaitingValue = false;
    } else if (arg === END_OF_OPTIONS) {
      kept.push(...argv.slice(index));
      break;
    } else if (arg === SETTINGS_FLAG) {
      awaitingValue = true;
    } else if (arg.startsWith(INLINE_PREFIX)) {
      value = arg.slice(INLINE_PREFIX.length);
    } else {
      kept.push(arg);
    }
  }
  if (awaitingValue) {
    throw new Error(`${SETTINGS_FLAG} was given with no value`);
  }
  return { argv: kept, value };
}

/**
 * The user's keys win, except `hooks`: those concatenate per event with hai's first, so a
 * hook of the user's own cannot discard hai's session-registry hooks. `enabledPlugins` and
 * `extraKnownMarketplaces` merge per entry with hai's on top, so the user can add plugins but
 * cannot override or drop hai's.
 */
export function mergeSettings(ours: Settings, theirs: Settings): { settings: Settings; warnings: string[] } {
  const settings = { ...ours, ...theirs };
  for (const key of PER_ENTRY_KEYS) {
    const entries = mergeEntries(ours[key], theirs[key]);
    if (entries !== undefined) {
      settings[key] = entries;
    }
  }
  const env = mergeEnv(ours.env, theirs.env);
  if (env !== undefined) {
    settings.env = env;
  }
  const hooks = mergeHooks(ours.hooks, theirs.hooks);
  if (hooks !== undefined) {
    settings.hooks = hooks;
  }
  const warnings: string[] = [];
  if (ours.apiKeyHelper !== undefined && settings.apiKeyHelper !== ours.apiKeyHelper) {
    warnings.push(API_KEY_HELPER_OVERRIDE_WARNING);
  }
  if (isPlainObject(ours.hooks) && !keepsOurHooks(ours.hooks, hooks)) {
    warnings.push(REGISTRATION_HOOK_OVERRIDE_WARNING);
  }
  return { settings, warnings };
}

/** Per variable with the user's on top, so their own `--settings` can still choose a model, and hai's other variables survive. */
function mergeEnv(ours: unknown, theirs: unknown): unknown {
  if (!isPlainObject(ours)) {
    return theirs;
  }
  return { ...ours, ...(isPlainObject(theirs) ? theirs : {}) };
}

/** The user may add entries, but hai's own are applied last so they cannot be overridden. */
function mergeEntries(ours: unknown, theirs: unknown): unknown {
  if (!isPlainObject(ours)) {
    return ours;
  }
  return { ...(isPlainObject(theirs) ? theirs : {}), ...ours };
}

/** Undefined when neither side has any, so no empty `hooks` key reaches claude. */
function mergeHooks(ours: unknown, theirs: unknown): unknown {
  if (!isPlainObject(ours) || !isPlainObject(theirs)) {
    // A shape this cannot merge: the user's wins, as every other key does, and the warning says so.
    return theirs ?? ours;
  }
  const merged: Record<string, unknown> = { ...ours, ...theirs };
  for (const [event, mine] of Object.entries(ours)) {
    const yours = theirs[event];
    if (Array.isArray(mine) && Array.isArray(yours)) {
      merged[event] = [...mine, ...yours];
    }
  }
  return merged;
}

/** Every command hai registered has to still be in the merged settings, or it was replaced. */
function keepsOurHooks(ours: Record<string, unknown>, merged: unknown): boolean {
  // Wrapped in an array so this is a string whatever `merged` turned out to be.
  const commands = JSON.stringify([merged]);
  return hookCommands(ours).every((command) => commands.includes(JSON.stringify(command)));
}

function hookCommands(hooks: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const groups of Object.values(hooks)) {
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const entry of Array.isArray((group as { hooks?: unknown }).hooks) ? (group as { hooks: unknown[] }).hooks : []) {
        const command = (entry as { command?: unknown }).command;
        if (typeof command === "string") {
          out.push(command);
        }
      }
    }
  }
  return out;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Resolved as claude resolves it: a value starting with `{` is inline JSON, anything else is a path. */
export async function readUserSettings(deps: { fs: Fs; cwd: string }, value: string): Promise<Settings> {
  const json = value.trimStart().startsWith("{") ? value : await readSettingsFile(deps, value);
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error(`${SETTINGS_FLAG} ${value} is not valid JSON`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${SETTINGS_FLAG} ${value} is not a JSON object`);
  }
  return parsed as Settings;
}

async function readSettingsFile(deps: { fs: Fs; cwd: string }, value: string): Promise<string> {
  const path = resolve(deps.cwd, value);
  const contents = await deps.fs.readText(path);
  if (contents === null) {
    throw new Error(`${SETTINGS_FLAG} ${value} cannot be read (looked for ${path})`);
  }
  return contents;
}
