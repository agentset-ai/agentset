import { waitUntil } from "@vercel/functions";
import { nanoid } from "nanoid";
import { z } from "zod/v4";

import { updateHostingSchema } from "@agentset/api-contract/schemas/hosting";
import { Prisma } from "@agentset/db";
import { db } from "@agentset/db/client";
import { deleteAsset, uploadImage } from "@agentset/storage";
import { prefixId } from "@agentset/utils";

import { isKnownDefaultPrompt } from "../../agentic-search/prompts";
import { expireHostingCache } from "../../cache/runtime-cache";
import { env } from "../../env";
import { AgentsetApiError } from "../../errors";

export const updateHosting = async ({
  namespaceId,
  input,
}: {
  namespaceId: string;
  input: z.infer<typeof updateHostingSchema>;
}) => {
  const hosting = await db.hosting.findFirst({
    where: { namespaceId },
    select: {
      id: true,
      namespaceId: true,
      logo: true,
      ogImage: true,
      rerankConfig: true,
    },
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

  const newRerankConfig = hosting.rerankConfig
    ? structuredClone(hosting.rerankConfig)
    : ({} as PrismaJson.HostingRerankConfig);

  if (input.rerankModel) newRerankConfig.model = input.rerankModel;
  if (input.rerankLimit) newRerankConfig.limit = input.rerankLimit;

  try {
    const updatedHosting = await db.hosting.update({
      where: {
        id: hosting.id,
      },
      data: {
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
        rerankConfig:
          Object.keys(newRerankConfig).length > 0
            ? newRerankConfig
            : Prisma.DbNull,
        ...(input.llmModel && {
          llmConfig: { model: input.llmModel },
        }),
        ...(input.topK && { topK: input.topK }),
      },
    });

    // K6/K7: the proxy routes the next request with the new state
    await expireHostingCache(hosting.id);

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
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new AgentsetApiError({
        code: "conflict",
        message: `The slug "${input.slug}" is already in use.`,
      });
    }
    throw error;
  }
};
