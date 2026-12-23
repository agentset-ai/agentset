/** The AI SDK warning logger the server installs (lib/ai-sdk-warnings.ts). */
import { logAiSdkWarnings } from "@/lib/ai-sdk-warnings";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("logAiSdkWarnings", () => {
  it("logs every warning but the temperature reasoning models drop", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    logAiSdkWarnings({
      provider: "azure.responses",
      model: "gpt-5.5",
      warnings: [
        {
          type: "unsupported",
          feature: "temperature",
          details: "temperature is not supported for reasoning models",
        },
        {
          type: "unsupported",
          feature: "topP",
          details: "topP is not supported for reasoning models",
        },
        { type: "compatibility", feature: "seed" },
        { type: "deprecated", setting: "system", message: "Use instructions." },
        { type: "other", message: "Something else." },
      ],
    });

    expect(warn.mock.calls.map(([line]) => line as string)).toEqual([
      'AI SDK Warning (azure.responses / gpt-5.5): {"type":"unsupported","feature":"topP","details":"topP is not supported for reasoning models"}',
      'AI SDK Warning (azure.responses / gpt-5.5): {"type":"compatibility","feature":"seed"}',
      'AI SDK Warning (azure.responses / gpt-5.5): {"type":"deprecated","setting":"system","message":"Use instructions."}',
      'AI SDK Warning (azure.responses / gpt-5.5): {"type":"other","message":"Something else."}',
    ]);
  });

  it("logs a warning without a provider scope", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    logAiSdkWarnings({ warnings: [{ type: "other", message: "Unscoped." }] });

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      'AI SDK Warning: {"type":"other","message":"Unscoped."}',
    );
  });
});
