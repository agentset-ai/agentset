/**
 * The provider requests the engine's models make, on the wire: URLs, API
 * versions and the options that change model behaviour (Voyage input type,
 * Responses API storage and encrypted reasoning).
 */
import { embed, generateText } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { importForRegion } from "./helpers/region";

vi.mock("../src/env", () => ({
  env: {
    DEFAULT_AZURE_API_KEY: "test-key",
    DEFAULT_AZURE_RESOURCE_NAME: "test-resource",
  },
}));

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

const EMBEDDING = [0.1, 0.2, 0.3];

/** Answers every provider call like the provider would; records the request. */
const stubFetch = () => {
  const calls: Captured[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const body = JSON.parse(init?.body as string) as Record<string, unknown>;
      calls.push({ url, headers: new Headers(init?.headers), body });

      const json = (data: unknown) =>
        Promise.resolve(
          new Response(JSON.stringify(data), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );

      if (url.includes("generativelanguage.googleapis.com")) {
        return json({ embedding: { values: EMBEDDING } });
      }
      if (url.endsWith("/responses") || url.includes("/responses?")) {
        return json({
          id: "resp_1",
          created_at: 0,
          model: body.model,
          status: "completed",
          incomplete_details: null,
          output: [
            {
              type: "message",
              role: "assistant",
              id: "msg_1",
              status: "completed",
              content: [{ type: "output_text", text: "ok", annotations: [] }],
            },
          ],
          usage: {
            input_tokens: 1,
            input_tokens_details: { cached_tokens: 0 },
            output_tokens: 1,
            output_tokens_details: { reasoning_tokens: 0 },
          },
        });
      }
      return json({
        object: "list",
        model: body.model,
        data: [{ object: "embedding", index: 0, embedding: EMBEDDING }],
        usage: { prompt_tokens: 1, total_tokens: 1 },
      });
    }),
  );
  return calls;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const importEngine = (region: "us" | "eu") =>
  importForRegion(region, async () => ({
    ...(await import("../src/embedding")),
    ...(await import("../src/llm")),
  }));

describe("embedding requests", () => {
  it.each(["query", "document"] as const)(
    "sends Voyage the %s input type",
    async (type) => {
      const calls = stubFetch();
      const { getNamespaceEmbeddingModel } = await importEngine("us");
      const model = await getNamespaceEmbeddingModel(
        {
          embeddingConfig: {
            provider: "VOYAGE",
            model: "voyage-3",
            apiKey: "key",
          },
        },
        type,
      );

      const result = await embed({ model, value: "hello" });

      expect(result.embedding).toEqual(EMBEDDING);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe("https://api.voyageai.com/v1/embeddings");
      expect(calls[0]!.body).toMatchObject({
        input: ["hello"],
        model: "voyage-3",
        input_type: type,
      });
    },
  );

  it("sends OpenAI no input type", async () => {
    const calls = stubFetch();
    const { getNamespaceEmbeddingModel } = await importEngine("us");
    const model = await getNamespaceEmbeddingModel({
      embeddingConfig: {
        provider: "OPENAI",
        model: "text-embedding-3-small",
        apiKey: "key",
      },
    });

    await embed({ model, value: "hello" });

    expect(calls[0]!.url).toBe("https://api.openai.com/v1/embeddings");
    expect(calls[0]!.body).toMatchObject({
      input: ["hello"],
      model: "text-embedding-3-small",
    });
    expect(calls[0]!.body).not.toHaveProperty("input_type");
  });

  it.each(["us", "eu"] as const)(
    "calls the managed Azure deployment with the preview API on %s",
    async (region) => {
      const calls = stubFetch();
      const { getNamespaceEmbeddingModel } = await importEngine(region);
      const model = await getNamespaceEmbeddingModel({
        embeddingConfig: {
          provider: "MANAGED_OPENAI",
          model: "text-embedding-3-large",
        },
      });

      await embed({ model, value: "hello" });

      expect(calls[0]!.url).toBe(
        "https://test-resource.openai.azure.com/openai/v1/embeddings?api-version=preview",
      );
      expect(calls[0]!.headers.get("api-key")).toBe("test-key");
      expect(calls[0]!.body).toMatchObject({
        model: "text-embedding-3-large",
      });
    },
  );

  it("defaults a customer Azure deployment to the preview API", async () => {
    const calls = stubFetch();
    const { getNamespaceEmbeddingModel } = await importEngine("us");
    const model = await getNamespaceEmbeddingModel({
      embeddingConfig: {
        provider: "AZURE_OPENAI",
        model: "text-embedding-3-large",
        resourceName: "customer-resource",
        deployment: "embeddings",
        apiKey: "customer-key",
      },
    });

    await embed({ model, value: "hello" });

    expect(calls[0]!.url).toBe(
      "https://customer-resource.openai.azure.com/openai/v1/embeddings?api-version=preview",
    );
    expect(calls[0]!.headers.get("api-key")).toBe("customer-key");
    expect(calls[0]!.body).toMatchObject({ model: "embeddings" });
  });

  it("calls Google's embedding API", async () => {
    const calls = stubFetch();
    const { getNamespaceEmbeddingModel } = await importEngine("us");
    const model = await getNamespaceEmbeddingModel({
      embeddingConfig: {
        provider: "GOOGLE",
        model: "text-embedding-004",
        apiKey: "key",
      },
    });

    const result = await embed({ model, value: "hello" });

    expect(result.embedding).toEqual(EMBEDDING);
    expect(calls[0]!.url).toContain(
      "generativelanguage.googleapis.com/v1beta/models/text-embedding-004:",
    );
  });
});

describe("language model requests (Azure Responses API)", () => {
  const RESPONSES_URL =
    "https://test-resource.openai.azure.com/openai/v1/responses?api-version=preview";

  it("stores nothing and round-trips encrypted reasoning on eu", async () => {
    const calls = stubFetch();
    const { getNamespaceLanguageModel } = await importEngine("eu");
    const { model, providerOptions } =
      getNamespaceLanguageModel("openai:gpt-5.5");

    const result = await generateText({ model, providerOptions, prompt: "hi" });

    expect(result.text).toBe("ok");
    expect(calls[0]!.url).toBe(RESPONSES_URL);
    expect(calls[0]!.headers.get("api-key")).toBe("test-key");
    expect(calls[0]!.body).toMatchObject({
      model: "gpt-5.5",
      store: false,
      include: ["reasoning.encrypted_content"],
    });
  });

  it("stores nothing for a non-reasoning model on eu", async () => {
    const calls = stubFetch();
    const { getNamespaceLanguageModel } = await importEngine("eu");
    const { model, providerOptions } =
      getNamespaceLanguageModel("openai:gpt-4.1");

    await generateText({ model, providerOptions, prompt: "hi" });

    expect(calls[0]!.body).toMatchObject({ model: "gpt-4.1", store: false });
    expect(calls[0]!.body).not.toHaveProperty("include");
  });

  it("keeps the deployment's defaults for a non-reasoning model on us", async () => {
    const calls = stubFetch();
    const { getNamespaceLanguageModel } = await importEngine("us");
    const { model, providerOptions } =
      getNamespaceLanguageModel("openai:gpt-5");

    await generateText({
      model,
      providerOptions,
      temperature: 0.3,
      prompt: "hi",
    });

    expect(calls[0]!.url).toBe(RESPONSES_URL);
    expect(calls[0]!.body).toMatchObject({
      model: "gpt-5-chat",
      temperature: 0.3,
    });
    expect(calls[0]!.body).not.toHaveProperty("store");
    expect(calls[0]!.body).not.toHaveProperty("include");
  });

  it("drops temperature for a reasoning model", async () => {
    const calls = stubFetch();
    const { getNamespaceLanguageModel } = await importEngine("us");
    const { model, providerOptions } =
      getNamespaceLanguageModel("openai:gpt-5-mini");

    await generateText({
      model,
      providerOptions,
      temperature: 0.3,
      prompt: "hi",
    });

    expect(calls[0]!.body).toMatchObject({ model: "gpt-5-mini" });
    expect(calls[0]!.body).not.toHaveProperty("temperature");
  });
});
