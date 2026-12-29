import { join } from "node:path";
import { DEFAULT_MODELS } from "../auth/claude-env.js";
import type { Logger } from "../log/logger.js";
import type { Env } from "../system/env.js";
import type { Fs } from "../system/fs.js";
import type { Settings } from "./settings.js";

const ALIAS = /^(default|best|opusplan|opus|sonnet|haiku)(\[1m\])?$/i;

/** A Bedrock model ID, an inference profile (`eu.anthropic.…`, `us-gov.anthropic.…`) or an ARN. */
const BEDROCK_ID = /^(arn:|([a-z][a-z-]*\.)?anthropic\.)/i;

const FAMILY = /opus|sonnet|haiku/i;

const LONG_CONTEXT = /\[1m\]$/i;

const LONG_CONTEXT_FAMILIES = ["opus", "sonnet"];

const MODEL_FLAG = "--model";

const MODEL_VAR = "ANTHROPIC_MODEL";
const SMALL_FAST_VAR = "ANTHROPIC_SMALL_FAST_MODEL";
const SUBAGENT_VAR = "CLAUDE_CODE_SUBAGENT_MODEL";

/**
 * Variables a settings.json `env` can use to pick a model. `ANTHROPIC_MODEL` takes an alias and
 * treats an empty value as unset, so it is corrected with the alias; the other two take a literal
 * model ID, so they are corrected with the route's pinned ID for the family.
 */
const MODEL_CHOICE_VARS = [MODEL_VAR, SMALL_FAST_VAR, SUBAGENT_VAR];

/** What `CLAUDE_CODE_SUBAGENT_MODEL` holds to mean "use the session's model". */
const SUBAGENT_INHERIT = "inherit";

const INHERIT_VALUES = [SUBAGENT_INHERIT, "default"];

export interface RouteModelSettings {
  env?: Record<string, string>;
  model?: string;
}

/**
 * The settings half of the models hai picks for a Bedrock route. The same values already go in
 * the process environment, but a user settings.json `env` is applied over that, so a model ID
 * saved for another route would replace them. Flag settings outrank settings.json.
 */
export function routeModelEnv(source: Env): Record<string, string> | undefined {
  const entries = Object.keys(DEFAULT_MODELS).flatMap((name) => {
    const value = source[name];
    return value === undefined || value === "" ? [] : [[name, value] as const];
  });
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/**
 * Where the route's model variables come from. `added` carries them when hai resolved the route
 * itself. A nested hai resolves nothing, so the session around it already holds them, and it is
 * a Bedrock session if the switch is set.
 */
function routeModelSource(input: { env: Env; added: Record<string, string>; nested: boolean }): Env {
  if (!input.nested) {
    return input.added;
  }
  return input.env.CLAUDE_CODE_USE_BEDROCK === "1" ? input.env : {};
}

/**
 * What a model hai cannot use on a Bedrock route should become, or undefined when it is usable
 * as it is. A first-party ID such as `claude-opus-5-6` is not a Bedrock model, so it maps to the
 * alias of its family, keeping a `[1m]` suffix for opus and sonnet and dropping it for haiku, and anything
 * unrecognisable to `default`.
 */
export function replacementModel(model: string): string | undefined {
  if (ALIAS.test(model) || BEDROCK_ID.test(model)) {
    return undefined;
  }
  const family = familyOf(model);
  if (family === undefined) {
    return "default";
  }
  return LONG_CONTEXT.test(model) && LONG_CONTEXT_FAMILIES.includes(family) ? `${family}[1m]` : family;
}

/** Undefined when the user's own `--settings` does not mention it; an empty value there unsets it. */
function userSetsEnvModel(value: unknown): boolean | undefined {
  return value === undefined ? undefined : value !== "";
}

function isInherit(value: string): boolean {
  return INHERIT_VALUES.includes(value.trim().toLowerCase());
}

function familyOf(model: string): string | undefined {
  return FAMILY.exec(model)?.[0]?.toLowerCase();
}

/**
 * The value to put in `name` instead of `chosen`, undefined when `chosen` works on the route,
 * or null when it does not and the route pins no ID to replace it with.
 */
function correctedChoice(name: string, chosen: string, pinned: Record<string, string>): string | null | undefined {
  if (name === MODEL_VAR) {
    const alias = replacementModel(chosen);
    return alias === "default" ? "" : alias;
  }
  const usable = name === SUBAGENT_VAR ? isInherit(chosen) || ALIAS.test(chosen) || BEDROCK_ID.test(chosen) : BEDROCK_ID.test(chosen);
  if (usable) {
    return undefined;
  }
  const family = familyOf(chosen);
  if (family === undefined) {
    return name === SUBAGENT_VAR ? SUBAGENT_INHERIT : (pinned.ANTHROPIC_DEFAULT_HAIKU_MODEL ?? null);
  }
  return pinned[`ANTHROPIC_DEFAULT_${family.toUpperCase()}_MODEL`] ?? null;
}

/** `--model` outranks the `model` setting and `ANTHROPIC_MODEL`, but not the small-fast or subagent variables. */
function modelFlagGiven(forwarded: string[]): boolean {
  const end = forwarded.indexOf("--");
  const options = end === -1 ? forwarded : forwarded.slice(0, end);
  return options.some((arg) => arg === MODEL_FLAG || arg.startsWith(`${MODEL_FLAG}=`));
}

/** Lowest precedence first: user, then project, then local project settings. */
function settingsFiles(input: { env: Env; cwd: string; inContainer: boolean }): string[] {
  const configDir = input.env.CLAUDE_CONFIG_DIR;
  const userDir = !input.inContainer && configDir !== undefined && configDir !== "" ? configDir : join(input.env.HOME ?? "", ".claude");
  return [join(userDir, "settings.json"), join(input.cwd, ".claude", "settings.json"), join(input.cwd, ".claude", "settings.local.json")];
}

async function readSettingsFiles(deps: { fs: Fs }, paths: string[]): Promise<Settings[]> {
  const files: Settings[] = [];
  for (const path of paths) {
    const parsed = parseObject(await deps.fs.readText(path));
    if (parsed !== undefined) {
      files.push(parsed);
    }
  }
  return files;
}

/** The value of the last file to define it, which is the one claude applies. */
function lastDefined(files: Settings[], pick: (file: Settings) => unknown): string | undefined {
  let found: string | undefined;
  for (const file of files) {
    const value = pick(file);
    if (typeof value === "string" && value !== "") {
      found = value;
    }
  }
  return found;
}

function envVar(file: Settings, name: string): unknown {
  const env = file.env;
  return typeof env === "object" && env !== null ? (env as Record<string, unknown>)[name] : undefined;
}

function parseObject(text: string | null): Settings | undefined {
  if (text === null) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Settings) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The model settings to pass in `--settings` for a route where hai picks the models; empty
 * on any other route. Whatever the user's own `--settings` sets is left to them, since it wins
 * the merge anyway. `inContainer` is container mode, where claude reads the bind-mounted home
 * and never sees the host's `CLAUDE_CONFIG_DIR` or an exported `ANTHROPIC_MODEL`.
 */
export async function routeModelSettings(
  deps: { fs: Fs; env: Env; cwd: string; logger: Logger },
  input: { added: Record<string, string>; forwarded: string[]; nested?: boolean; userSettings?: Settings; inContainer?: boolean }
): Promise<RouteModelSettings> {
  const pinned = routeModelEnv(routeModelSource({ env: deps.env, added: input.added, nested: input.nested === true }));
  if (pinned === undefined) {
    return { env: pinned };
  }
  const files = await readSettingsFiles(deps, settingsFiles({ env: deps.env, cwd: deps.cwd, inContainer: input.inContainer === true }));
  const own = input.userSettings ?? {};
  const ownEnv = typeof own.env === "object" && own.env !== null ? (own.env as Record<string, unknown>) : {};
  const env = { ...pinned };
  const flagGiven = modelFlagGiven(input.forwarded);

  const exported = deps.env.ANTHROPIC_MODEL;
  const exportedModel = input.inContainer !== true && exported !== undefined && exported !== "" ? exported : undefined;
  let envModelSet = false;
  for (const name of MODEL_CHOICE_VARS) {
    const fromSettings = lastDefined(files, (file) => envVar(file, name));
    const chosen = fromSettings ?? (name === MODEL_VAR ? exportedModel : undefined);
    const source = fromSettings === undefined ? "your environment sets" : "your settings set";
    const fix = chosen === undefined || (name === MODEL_VAR && flagGiven) ? undefined : correctedChoice(name, chosen, pinned);
    if (fix === null && ownEnv[name] === undefined) {
      deps.logger.say(`${source} ${name} to "${chosen}", which is not available on this route, and the route pins no model to replace it with`);
    } else if (fix !== undefined && fix !== null && ownEnv[name] === undefined) {
      deps.logger.say(
        `${source} ${name} to "${chosen}", which is not available on this route, so hai is using "${fix === "" ? "the default" : fix}" for this session`
      );
      env[name] = fix;
    }
    if (name === MODEL_VAR) {
      envModelSet = userSetsEnvModel(ownEnv[name]) ?? (chosen !== undefined && fix !== "");
    }
  }

  const configured = lastDefined(files, (file) => file.model);
  const replacement = configured === undefined ? undefined : replacementModel(configured);
  let model: string | undefined;
  if (replacement !== undefined && !flagGiven && !envModelSet && typeof own.model !== "string") {
    deps.logger.say(`your settings choose the model "${configured}", which is not available on this route, so hai is using "${replacement}" for this session`);
    model = replacement;
  }
  return { env, model };
}
