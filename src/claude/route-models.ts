import { join } from "node:path";
import { DEFAULT_MODELS } from "../auth/claude-env.js";
import type { Logger } from "../log/logger.js";
import type { Env } from "../system/env.js";
import type { Fs } from "../system/fs.js";

const ALIAS = /^(default|best|opusplan|opus|sonnet|haiku)(\[1m\])?$/i;

/** A Bedrock model ID, an inference profile (`eu.anthropic.…`) or an ARN. */
const BEDROCK_ID = /^(arn:|([a-z]+\.)?anthropic\.)/i;

const FAMILY = /opus|sonnet|haiku/i;

const LONG_CONTEXT_SUFFIX = "[1m]";

const MODEL_FLAG = "--model";

export interface RouteModelSettings {
  env?: Record<string, string>;
  model?: string;
}

/**
 * The settings half of the models hai picks for a Bedrock route. The same values already go in
 * the process environment, but a user settings.json `env` is applied over that, so a model ID
 * saved for another route would replace them. Flag settings outrank settings.json.
 */
export function routeModelEnv(added: Record<string, string>): Record<string, string> | undefined {
  const entries = Object.keys(DEFAULT_MODELS).flatMap((name) => (added[name] === undefined ? [] : [[name, added[name]] as const]));
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/**
 * What a `model` hai cannot use on a Bedrock route should become, or undefined when it is
 * usable as it is. A first-party ID such as `claude-opus-5-6` is not a Bedrock model, so it maps to
 * the alias of its family, and anything unrecognisable to `default`.
 */
export function replacementModel(model: string): string | undefined {
  if (ALIAS.test(model) || BEDROCK_ID.test(model)) {
    return undefined;
  }
  const family = FAMILY.exec(model)?.[0]?.toLowerCase();
  if (family === undefined) {
    return "default";
  }
  return model.endsWith(LONG_CONTEXT_SUFFIX) ? `${family}${LONG_CONTEXT_SUFFIX}` : family;
}

/** `--model` and `ANTHROPIC_MODEL` both outrank the `model` setting, so there is nothing to correct then. */
function modelChosenElsewhere(input: { env: Env; forwarded: string[] }): boolean {
  const exported = input.env.ANTHROPIC_MODEL;
  if (exported !== undefined && exported !== "") {
    return true;
  }
  const end = input.forwarded.indexOf("--");
  const options = end === -1 ? input.forwarded : input.forwarded.slice(0, end);
  return options.some((arg) => arg === MODEL_FLAG || arg.startsWith(`${MODEL_FLAG}=`));
}

/** Lowest precedence first: user, then project, then local project settings. */
function settingsFiles(input: { env: Env; cwd: string }): string[] {
  const configDir = input.env.CLAUDE_CONFIG_DIR;
  const userDir = configDir !== undefined && configDir !== "" ? configDir : join(input.env.HOME ?? "", ".claude");
  return [join(userDir, "settings.json"), join(input.cwd, ".claude", "settings.json"), join(input.cwd, ".claude", "settings.local.json")];
}

async function configuredModel(deps: { fs: Fs }, paths: string[]): Promise<string | undefined> {
  let model: string | undefined;
  for (const path of paths) {
    const parsed = parseObject(await deps.fs.readText(path));
    if (typeof parsed?.model === "string" && parsed.model !== "") {
      model = parsed.model;
    }
  }
  return model;
}

function parseObject(text: string | null): Record<string, unknown> | undefined {
  if (text === null) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The model settings to pass in `--settings` for a route where hai picks the models; empty
 * on any other route, where `added` carries no model variables.
 */
export async function routeModelSettings(
  deps: { fs: Fs; env: Env; cwd: string; logger: Logger },
  input: { added: Record<string, string>; forwarded: string[] }
): Promise<RouteModelSettings> {
  const env = routeModelEnv(input.added);
  if (env === undefined || modelChosenElsewhere({ env: deps.env, forwarded: input.forwarded })) {
    return { env };
  }
  const configured = await configuredModel(deps, settingsFiles({ env: deps.env, cwd: deps.cwd }));
  const replacement = configured === undefined ? undefined : replacementModel(configured);
  if (configured === undefined || replacement === undefined) {
    return { env };
  }
  deps.logger.say(`your settings choose the model "${configured}", which is not available on this route, so hai is using "${replacement}" for this session`);
  return { env, model: replacement };
}
