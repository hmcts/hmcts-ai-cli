import { describe, expect, it } from "vitest";
import { buildSettings, serialiseSettings } from "./settings.js";

const HOME = "/home/dev";
const HELPER = `${HOME}/.local/state/hai/gateway-token.sh`;
const PLUGINS = {
  extraKnownMarketplaces: { "agentic-plugins-marketplace": { source: { source: "github", repo: "hmcts/agentic-plugins-marketplace" } } },
  enabledPlugins: { "enterprise-controls@agentic-plugins-marketplace": true }
};

describe("buildSettings", () => {
  it("should ask for cross-session inbound inside a workspace, as run.sh does", () => {
    // Act / Assert
    expect(buildSettings({ inWorkspace: true })).toEqual({ ...PLUGINS, crossSessionInbound: "accept" });
  });

  it("should point at the api key helper on the gateway route", () => {
    // Act / Assert
    expect(buildSettings({ inWorkspace: false, apiKeyHelperPath: HELPER })).toEqual({ ...PLUGINS, apiKeyHelper: HELPER });
  });

  it("should carry both when a gateway session runs inside a workspace", () => {
    // Act / Assert
    expect(buildSettings({ inWorkspace: true, apiKeyHelperPath: HELPER })).toEqual({ ...PLUGINS, crossSessionInbound: "accept", apiKeyHelper: HELPER });
  });

  it("should carry the route's model variables and a replacement model", () => {
    // Act / Assert
    expect(buildSettings({ inWorkspace: false, models: { env: { ANTHROPIC_DEFAULT_OPUS_MODEL: "m" }, model: "opus" } })).toEqual({
      ...PLUGINS,
      env: { ANTHROPIC_DEFAULT_OPUS_MODEL: "m" },
      model: "opus"
    });
  });

  it("should carry no model settings when the route has none", () => {
    // Act / Assert
    expect(buildSettings({ inWorkspace: false, models: {} })).toEqual(PLUGINS);
  });

  it("should enable enterprise-controls by ID even outside a workspace with no helper", () => {
    // Act / Assert
    expect(buildSettings({ inWorkspace: false })).toEqual(PLUGINS);
  });
});

describe("serialiseSettings", () => {
  it("should inline the settings as json, whatever they carry", () => {
    // Act / Assert
    expect(serialiseSettings({ apiKeyHelper: HELPER })).toBe(`{"apiKeyHelper":"${HELPER}"}`);
  });
});
