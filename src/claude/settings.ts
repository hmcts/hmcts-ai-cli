import type { HookSettings } from "./hooks.js";
import type { RouteModelSettings } from "./route-models.js";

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

/**
 * Always inline JSON: the settings now depend on the working directory, so a file under the
 * shared state directory would be overwritten by a concurrent session in another repository.
 */
export function serialiseSettings(settings: Settings): string {
  return JSON.stringify(settings);
}

/** A user-supplied `--settings` can carry any shape claude accepts. */
export type Settings = Record<string, unknown>;
