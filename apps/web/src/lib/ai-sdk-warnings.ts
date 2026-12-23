import type { LogWarningsFunction, Warning } from "ai";

/**
 * Reasoning models drop the temperature the chat routes send, and the
 * provider reports it on every step of every chat.
 */
const isDroppedTemperature = (warning: Warning) =>
  warning.type === "unsupported" && warning.feature === "temperature";

/**
 * The AI SDK's warning logger (`AI_SDK_LOG_WARNINGS`): every warning (a
 * setting the provider drops, a compatibility mode, a deprecation) on the
 * console, except the dropped temperature.
 */
export const logAiSdkWarnings: LogWarningsFunction = ({
  warnings,
  provider,
  model,
}) => {
  const scope = provider && model ? ` (${provider} / ${model})` : "";
  for (const warning of warnings) {
    if (isDroppedTemperature(warning)) continue;
    console.warn(`AI SDK Warning${scope}: ${JSON.stringify(warning)}`);
  }
};
