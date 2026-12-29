import { describe, expect, it } from "vitest";
import { createFakeSeams } from "../__fixtures__/fake-seams.js";
import { DEFAULT_MODELS } from "../auth/claude-env.js";
import { replacementModel, routeModelEnv, routeModelSettings } from "./route-models.js";

const HOME = "/home/dev";
const CWD = "/work";
const USER_FILE = `${HOME}/.claude/settings.json`;
const PROJECT_FILE = `${CWD}/.claude/settings.json`;
const LOCAL_FILE = `${CWD}/.claude/settings.local.json`;
const ADDED = { CLAUDE_CODE_USE_BEDROCK: "1", ...DEFAULT_MODELS };

const withModel = (model: unknown) => JSON.stringify({ model });

function run(
  over: {
    env?: Record<string, string>;
    files?: Record<string, string>;
    added?: Record<string, string>;
    forwarded?: string[];
    nested?: boolean;
    userSettings?: Record<string, unknown>;
    userConfigDir?: string;
  } = {}
) {
  const seams = createFakeSeams({ env: { HOME, ...over.env }, cwd: CWD, files: over.files });
  const result = routeModelSettings(seams, {
    added: over.added ?? ADDED,
    forwarded: over.forwarded ?? [],
    nested: over.nested,
    userSettings: over.userSettings,
    userConfigDir: over.userConfigDir
  });
  return { seams, result };
}

describe("routeModelEnv", () => {
  it("should pick out only the model variables", () => {
    // Act / Assert
    expect(routeModelEnv(ADDED)).toEqual(DEFAULT_MODELS);
  });

  it("should use what the engineer exported, as the process environment does", () => {
    // Act / Assert
    expect(routeModelEnv({ ...ADDED, ANTHROPIC_DEFAULT_OPUS_MODEL: "mine" })?.ANTHROPIC_DEFAULT_OPUS_MODEL).toBe("mine");
  });

  it("should skip an empty variable", () => {
    // Act / Assert
    expect(routeModelEnv({ ANTHROPIC_DEFAULT_OPUS_MODEL: "" })).toBeUndefined();
  });

  it("should be undefined on a route that sets no models", () => {
    // Act / Assert
    expect(routeModelEnv({ CLAUDE_CODE_OAUTH_TOKEN: "t" })).toBeUndefined();
  });
});

describe("replacementModel", () => {
  it.each([
    ["opus", "opus"],
    ["Sonnet", "sonnet"],
    ["haiku", "haiku"],
    ["opusplan", "opusplan"],
    ["default", "default"],
    ["best", "best"],
    ["opus[1m]", "opus[1m]"],
    ["eu.anthropic.claude-opus-5-5[1m]", "eu.anthropic.claude-opus-5-5[1m]"],
    ["us-gov.anthropic.claude-sonnet-5-5", "us-gov.anthropic.claude-sonnet-5-5"],
    ["anthropic.claude-sonnet-5-5", "anthropic.claude-sonnet-5-5"],
    ["arn:aws:bedrock:eu-west-2:1:inference-profile/x", "arn:aws:bedrock:eu-west-2:1:inference-profile/x"]
  ])("should leave %s alone", (model) => {
    // Act / Assert
    expect(replacementModel(model)).toBeUndefined();
  });

  it.each([
    ["claude-opus-5-6", "opus"],
    ["claude-sonnet-5-5-20260101", "sonnet"],
    ["claude-haiku-5-5", "haiku"],
    ["claude-opus-5-6[1m]", "opus"],
    ["claude-haiku-5-5[1m]", "haiku"],
    ["gpt-5", "default"]
  ])("should replace %s with %s", (model, alias) => {
    // Act / Assert
    expect(replacementModel(model)).toBe(alias);
  });
});

describe("routeModelSettings", () => {
  it("should only carry the model variables when no settings file names a model", async () => {
    // Act
    const { seams, result } = run();

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS });
    expect(seams.lines).toEqual([]);
  });

  it("should carry nothing on a route that sets no models", async () => {
    // Act
    const { result } = run({ added: { CLAUDE_CODE_OAUTH_TOKEN: "t" }, files: { [USER_FILE]: withModel("claude-opus-5-6") } });

    // Assert
    expect(await result).toEqual({ env: undefined });
  });

  it("should replace a first-party model from user settings, and say so", async () => {
    // Act
    const { seams, result } = run({ files: { [USER_FILE]: withModel("claude-opus-5-6") } });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS, model: "opus" });
    expect(seams.lines.join("")).toContain('"claude-opus-5-6"');
    expect(seams.lines.join("")).toContain('"opus"');
  });

  it("should leave a usable model alone", async () => {
    // Act
    const { seams, result } = run({ files: { [USER_FILE]: withModel("sonnet") } });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS });
    expect(seams.lines).toEqual([]);
  });

  it("should read user settings from CLAUDE_CONFIG_DIR when it is set", async () => {
    // Act
    const { result } = run({
      env: { CLAUDE_CONFIG_DIR: "/cfg" },
      files: { "/cfg/settings.json": withModel("claude-haiku-5-5"), [USER_FILE]: withModel("opus") }
    });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS, model: "haiku" });
  });

  it("should fall back to the home directory when CLAUDE_CONFIG_DIR is empty", async () => {
    // Act
    const { result } = run({ env: { CLAUDE_CONFIG_DIR: "" }, files: { [USER_FILE]: withModel("claude-haiku-5-5") } });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS, model: "haiku" });
  });

  it("should let local project settings outrank project and user settings", async () => {
    // Act
    const { result } = run({
      files: { [USER_FILE]: withModel("claude-opus-5-6"), [PROJECT_FILE]: withModel("claude-haiku-5-5"), [LOCAL_FILE]: withModel("sonnet") }
    });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS });
  });

  it("should correct a project setting that outranks a usable user one", async () => {
    // Act
    const { result } = run({ files: { [USER_FILE]: withModel("opus"), [PROJECT_FILE]: withModel("claude-sonnet-5-5") } });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS, model: "sonnet" });
  });

  it.each([
    ["not JSON", "{nope"],
    ["not an object", "[1]"],
    ["a null", "null"],
    ["an empty model", withModel("")],
    ["a model that is not text", withModel(5)]
  ])("should ignore a settings file that is %s", async (_name, content) => {
    // Act
    const { result } = run({ files: { [USER_FILE]: content } });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS });
  });

  it("should not touch the model when --model is given", async () => {
    // Act
    const { seams, result } = run({ forwarded: ["--model", "x"], files: { [USER_FILE]: withModel("claude-opus-5-6") } });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS });
    expect(seams.fs.reads).toEqual([]);
  });

  it("should not touch the model when --model= is given", async () => {
    // Act
    const { result } = run({ forwarded: ["--model=x"], files: { [USER_FILE]: withModel("claude-opus-5-6") } });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS });
  });

  it("should treat --model after -- as prompt text", async () => {
    // Act
    const { result } = run({ forwarded: ["-p", "--", "--model"], files: { [USER_FILE]: withModel("claude-opus-5-6") } });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS, model: "opus" });
  });

  it("should not touch the model when ANTHROPIC_MODEL is exported", async () => {
    // Act
    const { result } = run({ env: { ANTHROPIC_MODEL: "x" }, files: { [USER_FILE]: withModel("claude-opus-5-6") } });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS });
  });

  it("should ignore an empty ANTHROPIC_MODEL", async () => {
    // Act
    const { result } = run({ env: { ANTHROPIC_MODEL: "" }, files: { [USER_FILE]: withModel("claude-opus-5-6") } });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS, model: "opus" });
  });

  it("should look under an empty path when HOME is unset", async () => {
    // Arrange
    const seams = createFakeSeams({ env: {}, cwd: CWD });

    // Act / Assert
    expect(await routeModelSettings(seams, { added: ADDED, forwarded: [] })).toEqual({ env: DEFAULT_MODELS });
  });

  it("should pin the models from the inherited environment in a nested hai on a Bedrock session", async () => {
    // Act
    const { result } = run({
      env: { CLAUDE_CODE_USE_BEDROCK: "1", ...DEFAULT_MODELS },
      added: {},
      nested: true,
      files: { [USER_FILE]: withModel("claude-opus-5-6") }
    });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS, model: "opus" });
  });

  it("should emit nothing in a nested hai when the session is not Bedrock", async () => {
    // Act
    const { result } = run({ env: { ...DEFAULT_MODELS }, added: {}, nested: true, files: { [USER_FILE]: withModel("claude-opus-5-6") } });

    // Assert
    expect(await result).toEqual({ env: undefined });
  });

  it("should ignore the inherited environment when hai resolved the route itself", async () => {
    // Act
    const { result } = run({ env: { CLAUDE_CODE_USE_BEDROCK: "1", ...DEFAULT_MODELS }, added: {} });

    // Assert
    expect(await result).toEqual({ env: undefined });
  });

  it("should read user settings from the given directory rather than CLAUDE_CONFIG_DIR", async () => {
    // Act
    const { result } = run({
      env: { CLAUDE_CONFIG_DIR: "/cfg" },
      userConfigDir: `${HOME}/.claude`,
      files: { "/cfg/settings.json": withModel("opus"), [USER_FILE]: withModel("claude-haiku-5-5") }
    });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS, model: "haiku" });
  });

  it("should leave the model to the user's own --settings when it names one", async () => {
    // Act
    const { seams, result } = run({ userSettings: { model: "sonnet" }, files: { [USER_FILE]: withModel("claude-opus-5-6") } });

    // Assert
    expect(await result).toEqual({ env: DEFAULT_MODELS });
    expect(seams.lines).toEqual([]);
  });

  describe("a model chosen through settings env", () => {
    const withEnv = (env: Record<string, unknown>) => JSON.stringify({ env });

    it.each(["ANTHROPIC_MODEL", "ANTHROPIC_SMALL_FAST_MODEL", "CLAUDE_CODE_SUBAGENT_MODEL"])("should replace a first-party %s with its alias", async (name) => {
      // Act
      const { seams, result } = run({ files: { [USER_FILE]: withEnv({ [name]: "claude-sonnet-5-6" }) } });

      // Assert
      expect(await result).toEqual({ env: { ...DEFAULT_MODELS, [name]: "sonnet" } });
      expect(seams.lines.join("")).toContain(name);
    });

    it("should leave a usable one alone", async () => {
      // Act
      const { result } = run({ files: { [USER_FILE]: withEnv({ ANTHROPIC_MODEL: "eu.anthropic.claude-opus-5-5" }) } });

      // Assert
      expect(await result).toEqual({ env: DEFAULT_MODELS });
    });

    it("should let a later file win", async () => {
      // Act
      const { result } = run({
        files: { [USER_FILE]: withEnv({ ANTHROPIC_MODEL: "claude-opus-5-6" }), [LOCAL_FILE]: withEnv({ ANTHROPIC_MODEL: "sonnet" }) }
      });

      // Assert
      expect(await result).toEqual({ env: DEFAULT_MODELS });
    });

    it("should leave the variable to the user's own --settings env", async () => {
      // Act
      const { result } = run({
        userSettings: { env: { ANTHROPIC_MODEL: "mine" } },
        files: { [USER_FILE]: withEnv({ ANTHROPIC_MODEL: "claude-opus-5-6" }) }
      });

      // Assert
      expect(await result).toEqual({ env: DEFAULT_MODELS });
    });

    it("should not correct anything when --model is given", async () => {
      // Act
      const { result } = run({ forwarded: ["--model", "x"], files: { [USER_FILE]: withEnv({ ANTHROPIC_MODEL: "claude-opus-5-6" }) } });

      // Assert
      expect(await result).toEqual({ env: DEFAULT_MODELS });
    });

    it.each([
      ["not a map", JSON.stringify({ env: "x" })],
      ["null", JSON.stringify({ env: null })],
      ["empty", withEnv({ ANTHROPIC_MODEL: "" })]
    ])("should ignore an env that is %s", async (_name, content) => {
      // Act
      const { result } = run({ files: { [USER_FILE]: content } });

      // Assert
      expect(await result).toEqual({ env: DEFAULT_MODELS });
    });

    it("should ignore a non-map own env", async () => {
      // Act
      const { result } = run({ userSettings: { env: null }, files: { [USER_FILE]: withEnv({ ANTHROPIC_MODEL: "claude-opus-5-6" }) } });

      // Assert
      expect(await result).toEqual({ env: { ...DEFAULT_MODELS, ANTHROPIC_MODEL: "opus" } });
    });
  });
});
