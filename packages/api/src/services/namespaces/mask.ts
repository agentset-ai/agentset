import type { Namespace } from "@agentset/db/types";

const MASK = "••••";

// shorter values are fully masked so the visible suffix never gives most of it away
const MIN_LENGTH_FOR_SUFFIX = 12;

/** `"••••"` plus the value's last 4 characters (long values only). */
export const maskSecret = (value: string) =>
  value.length >= MIN_LENGTH_FOR_SUFFIX ? `${MASK}${value.slice(-4)}` : MASK;

export const isMaskedSecret = (value: unknown) =>
  typeof value === "string" && value.startsWith(MASK);

// Credential fields per config column. Keys are kept (masked) so the config
// shape stays the same for its readers.
const SECRET_FIELDS = {
  embeddingConfig: ["apiKey"],
  vectorStoreConfig: ["apiKey"],
  fileStoreConfig: ["accessKeyId", "secretAccessKey"],
} as const satisfies Partial<Record<keyof Namespace, readonly string[]>>;

const maskFields = (config: unknown, fields: readonly string[]) => {
  if (!config || typeof config !== "object") return config;

  const masked: Record<string, unknown> = { ...config };
  for (const field of fields) {
    const value = masked[field];
    if (typeof value === "string") masked[field] = maskSecret(value);
  }

  return masked;
};

/**
 * Returns the namespace with provider credentials in its configs masked.
 * Columns that aren't selected are left out.
 */
export const maskNamespaceSecrets = <T extends object>(namespace: T): T => {
  const masked = { ...namespace } as Record<string, unknown>;
  for (const [column, fields] of Object.entries(SECRET_FIELDS)) {
    if (column in masked) {
      masked[column] = maskFields(masked[column], fields);
    }
  }

  return masked as T;
};
