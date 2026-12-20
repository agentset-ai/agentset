import type { EmbeddingModelV4 } from "@ai-sdk/provider";
import type { VoyageEmbeddingOptions } from "voyage-ai-provider";
import { wrapEmbeddingModel } from "ai";

/**
 * Tells providers that embed queries and documents differently (Voyage's
 * `input_type`) which one a model is for. Other providers pass through.
 */
export const withEmbeddingInputType = (
  model: EmbeddingModelV4,
  type: "document" | "query",
): EmbeddingModelV4 =>
  wrapEmbeddingModel({
    model,
    middleware: {
      transformParams: ({ params, model }) =>
        Promise.resolve(
          model.provider === "voyage.embedding"
            ? {
                ...params,
                providerOptions: {
                  ...params.providerOptions,
                  voyage: {
                    inputType: type,
                  } satisfies VoyageEmbeddingOptions,
                },
              }
            : params,
        ),
    },
  });
