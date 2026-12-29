import type { Env } from "../system/env.js";
import type { Fs } from "../system/fs.js";
import { STATE_DIR_MODE, STATE_FILE_MODE, stateDir, statePath } from "../system/state-dir.js";
import type { HookSettings } from "./hooks.js";
import type { RouteModelSettings } from "./route-models.js";

export const SETTINGS_FILE = "settings.json";

export const ENTERPRISE_CONTROLS_MARKETPLACE = "agentic-plugins-marketplace";
export const ENTERPRISE_CONTROLS_PLUGIN = `enterprise-controls@${ENTERPRISE_CONTROLS_MARKETPLACE}`;

export function buildSettings(input: { inWorkspace: boolean; apiKeyHelperPath?: string; hooks?: HookSettings; models?: RouteModelSettings }): Settings {
  // Enabled by ID here, never through --plugin-dir: a directory-loaded plugin gets the `@inline` ID, so
  // inside cft-workspace, whose own settings enable this ID, every hook would run twice.
  const settings: Settings = {
    extraKnownMarketplaces: { [ENTERPRISE_CONTROLS_MARKETPLACE]: { source: { source: "github", repo: "hmcts/agentic-plugins-marketplace" } } },
    enabledPlugins: { [ENTERPRISE_CONTROLS_PLUGIN]: true }
  };
  if (input.inWorkspace) {
    // Claude Code ignores crossSessionInbound in project settings, so it has to come in through --settings.
    settings.crossSessionInbound = "accept";
  }
  if (input.apiKeyHelperPath !== undefined) {
    settings.apiKeyHelper = input.apiKeyHelperPath;
  }
  if (input.hooks !== undefined) {
    settings.hooks = input.hooks;
  }
  if (input.models?.env !== undefined) {
    settings.env = input.models.env;
  }
  if (input.models?.model !== undefined) {
    settings.model = input.models.model;
  }
  return settings;
}

/** `--settings` takes either JSON or a path; a path is only worth the write when the settings carry the apiKeyHelper. */
export async function materialiseSettings(deps: { fs: Fs; env: Env }, settings: Settings, asFile: boolean): Promise<string> {
  const json = JSON.stringify(settings);
  if (!asFile) {
    return json;
  }
  const path = statePath(deps.env, SETTINGS_FILE);
  await deps.fs.mkdirp(stateDir(deps.env), { mode: STATE_DIR_MODE });
  await deps.fs.writeText(path, `${json}\n`, { mode: STATE_FILE_MODE });
  return path;
}

/** A user-supplied `--settings` can carry any shape claude accepts. */
export type Settings = Record<string, unknown>;
