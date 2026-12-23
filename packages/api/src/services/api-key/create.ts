import { z } from "zod/v4";

import { drizzleDb } from "@agentset/db/client";
import { organizationApiKey as organizationApiKeyTable } from "@agentset/db/drizzle";

import { API_KEY_PREFIX } from "../../api-key-region";

const characters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
// bytes at or above this are skipped so every character is equally likely
const byteLimit = 256 - (256 % characters.length);

const keyGenerator = (prefix?: string, length = 16) => {
  let apiKey = `${prefix || ""}`;
  let remaining = length;
  while (remaining > 0) {
    for (const byte of crypto.getRandomValues(new Uint8Array(remaining * 2))) {
      if (byte >= byteLimit) continue;
      apiKey += characters[byte % characters.length];
      if (--remaining === 0) break;
    }
  }

  return apiKey;
};

export const createApiKeySchema = z.object({
  organizationId: z.string(),
  label: z.string(),
  scope: z.enum(["all"]),
});

export const createApiKey = async (
  data: z.infer<typeof createApiKeySchema>,
) => {
  const [apiKey] = await drizzleDb
    .insert(organizationApiKeyTable)
    .values({
      label: data.label,
      scope: data.scope,
      organizationId: data.organizationId,
      key: keyGenerator(API_KEY_PREFIX),
    })
    .returning();

  // nothing to expire: unknown keys aren't cached (K1)
  return apiKey!;
};
