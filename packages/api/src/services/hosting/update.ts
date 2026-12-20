import { waitUntil } from "@vercel/functions";
import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { z } from "zod/v4";

import type { HostingRerankConfig } from "@agentset/db/types";
import { updateHostingSchema } from "@agentset/api-contract/schemas/hosting";
import { drizzleDb } from "@agentset/db/client";
import {
  hosting as hostingTable,
  updateOrThrow,
  whereOf,
} from "@agentset/db/drizzle";
import { deleteAsset, uploadImage } from "@agentset/storage";
import { prefixId } from "@agentset/utils";
import { DEFAULT_RERANKER } from "@agentset/validation";

import { isKnownDefaultPrompt } from "../../agentic-search/prompts";
import { env } from "../../env";
import { AgentsetApiError } from "../../errors";
import { expireHostingCache } from "../../hosting/cache";
import { isUniqueViolation } from "../unique-violation";

type UpdateHostingInput = z.infer<typeof updateHostingSchema>;

/**
 * B-11: the rerank config to store. The PATCH's `rerankModel` and
 * `rerankLimit` merge onto the stored config, and both onto the defaults
 * GET shows for a missing one, so the stored config always has a `model`
 * (the limit defaults on read). Rows stored without one before the fix
 * get it on their next update (or from scripts/repair-b11.ts). Null when
 * nothing was stored and nothing is set.
 */
export const mergeRerankConfig = (
  stored: Partial<HostingRerankConfig> | null,
  input: Pick<UpdateHostingInput, "rerankModel" | "rerankLimit">,
): HostingRerankConfig | null => {
  if (!stored && !input.rerankModel && input.rerankLimit === undefined) {
    return null;
  }
  return {
    ...stored,
    model: input.rerankModel ?? stored?.model ?? DEFAULT_RERANKER,
    ...(input.rerankLimit !== undefined && { limit: input.rerankLimit }),
  };
};

export const updateHosting = async ({
  namespaceId,
  input,
}: {
  namespaceId: string;
  input: UpdateHostingInput;
}) => {
  const hosting = await drizzleDb.query.hosting.findFirst({
    where: whereOf({ namespaceId }),
    columns: {
      id: true,
      namespaceId: true,
      slug: true,
      logo: true,
      ogImage: true,
      rerankConfig: true,
    },
    with: { domain: { columns: { slug: true } } },
  });

  if (!hosting) {
    throw new AgentsetApiError({
      code: "not_found",
      message: "Hosting is not enabled for this namespace",
    });
  }

  const logo = input.logo;
  const newLogo =
    typeof logo === "string"
      ? await uploadImage(
          `namespaces/${prefixId(namespaceId, "ns_")}/hosting/logo_${nanoid(7)}`,
          logo,
        )
      : logo;

  const ogImage = input.ogImage;
  const newOgImage =
    typeof ogImage === "string"
      ? await uploadImage(
          `namespaces/${prefixId(namespaceId, "ns_")}/hosting/og_image_${nanoid(7)}`,
          ogImage,
        )
      : ogImage;

  const newRerankConfig = mergeRerankConfig(hosting.rerankConfig, input);

  try {
    // undefined values are left as they are (as Prisma did); the rerank
    // config is always written, so there is always something to set
    const updatedHosting = await updateOrThrow(
      drizzleDb
        .update(hostingTable)
        .set({
          title: input.title,
          ...(input.slug && { slug: input.slug }),
          ...(newLogo !== undefined && {
            logo: newLogo ? newLogo.url : null,
          }),
          ogTitle: input.ogTitle,
          ogDescription: input.ogDescription,
          ...(newOgImage !== undefined && {
            ogImage: newOgImage ? newOgImage.url : null,
          }),
          protected: input.protected,
          allowedEmails: input.allowedEmails ?? undefined,
          allowedEmailDomains: input.allowedEmailDomains ?? undefined,
          // default-shaped prompts (incl. re-saves of the prefilled default and
          // "" via the public API) store null = track Agentset's default
          systemPrompt:
            input.systemPrompt === undefined
              ? undefined
              : isKnownDefaultPrompt(input.systemPrompt)
                ? null
                : input.systemPrompt,
          exampleQuestions: input.exampleQuestions,
          exampleSearchQueries: input.exampleSearchQueries,
          welcomeMessage: input.welcomeMessage,
          citationMetadataPath: input.citationMetadataPath,
          searchEnabled: input.searchEnabled,
          // null: SQL NULL (Prisma.DbNull)
          rerankConfig: newRerankConfig,
          ...(input.llmModel && {
            llmConfig: { model: input.llmModel },
          }),
          ...(input.topK && { topK: input.topK }),
        })
        .where(eq(hostingTable.id, hosting.id))
        .returning(),
      "Hosting not found",
    );

    // K6/K7: the next request is routed with the new state, by the old
    // slug too
    await expireHostingCache(hosting.id, {
      slugs: [hosting.slug, updatedHosting.slug],
      domains: [hosting.domain?.slug],
    });

    // Delete old logo if it exists
    if ((newLogo || newLogo === null) && hosting.logo) {
      waitUntil(deleteAsset(hosting.logo.replace(`${env.ASSETS_S3_URL}/`, "")));
    }

    // Delete old ogImage if it exists
    if ((newOgImage || newOgImage === null) && hosting.ogImage) {
      waitUntil(
        deleteAsset(hosting.ogImage.replace(`${env.ASSETS_S3_URL}/`, "")),
      );
    }

    return updatedHosting;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AgentsetApiError({
        code: "conflict",
        message: `The slug "${input.slug}" is already in use.`,
      });
    }
    throw error;
  }
};
