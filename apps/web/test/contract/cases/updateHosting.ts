import type { ContractCase, OperationCases } from "../types";
import { ASSETS_URL } from "../world";
import {
  json,
  JSON_HEADERS,
  malformedBodyCases,
  namespaceAccessCases,
  NS,
} from "./helpers";

export const PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

export const updateHostingCases = (method: "PATCH" | "PUT"): ContractCase[] => {
  const base = {
    method,
    path: `${NS}/hosting`,
    headers: JSON_HEADERS,
  } as const;
  return [
    {
      ...base,
      name: "title-search",
      title: "title + searchEnabled -> 200, runtime cache tag expired",
      body: json({ title: "New", searchEnabled: false }),
    },
    { ...base, name: "empty-object", title: "{} -> 200", body: "{}" },
    {
      ...base,
      name: "many-fields",
      title: "lists, prompt, models and limits",
      body: json({
        slug: "Docs Help",
        ogTitle: "Docs help",
        ogDescription: "Answers from the docs",
        protected: false,
        allowedEmails: ["Owner@Example.test"],
        allowedEmailDomains: [" Example.TEST "],
        systemPrompt: "Answer briefly.",
        exampleQuestions: ["How do I start?"],
        exampleSearchQueries: ["getting started"],
        welcomeMessage: "Hi",
        citationMetadataPath: "source.url",
        rerankModel: "cohere:rerank-v4.0-fast",
        rerankLimit: 10,
        llmModel: "openai:gpt-5-mini",
        topK: 20,
      }),
    },
    {
      ...base,
      name: "system-prompt-null",
      title: "systemPrompt null is stored as null",
      body: json({ systemPrompt: null }),
    },
    {
      ...base,
      name: "logo-base64",
      title: "base64 PNG logo is uploaded; the old one deleted",
      body: json({ logo: PNG_DATA_URL }),
    },
    {
      ...base,
      name: "logo-null",
      title: "logo null clears it and deletes the asset",
      body: json({ logo: null }),
    },
    {
      ...base,
      name: "logo-assets-url",
      title: "assets URL is fetched and uploaded again",
      body: json({ ogImage: `${ASSETS_URL}/uploads/new-og.png` }),
    },
    {
      ...base,
      name: "logo-foreign-url",
      title: "image URL outside the assets bucket -> 422",
      body: json({ logo: "https://images.example.test/logo.png" }),
    },
    {
      ...base,
      name: "logo-invalid",
      title: "data URL that isn't an image -> 422",
      body: json({ logo: "data:image/png;base64,AAAA" }),
    },
    {
      ...base,
      name: "top-k-zero",
      title: "topK 0 -> 422",
      body: json({ topK: 0 }),
    },
    {
      ...base,
      name: "emails-with-spaces",
      title: "email format is checked before trimming -> 422",
      body: json({ allowedEmails: [" a@b.com "] }),
    },
    {
      ...base,
      name: "too-many-questions",
      title: "5 example questions -> 422",
      body: json({ exampleQuestions: ["1", "2", "3", "4", "5"] }),
    },
    {
      ...base,
      name: "rerank-limit-only",
      title: "rerankLimit alone on a null config -> stored, then 422 (B-11)",
      ref: "B-11",
      body: json({ rerankLimit: 5 }),
    },
    {
      ...base,
      name: "zeroentropy-reranker",
      title: "ZeroEntropy reranker: US 200, EU 422",
      body: json({ rerankModel: "zeroentropy:zerank-1" }),
    },
    {
      ...base,
      name: "slug-taken",
      title: "slug of another hosting -> 409",
      body: json({ slug: "free-hosting" }),
    },
    {
      ...base,
      name: "not-enabled",
      title: "namespace without hosting -> 404",
      path: "/v1/namespace/nspinecone/hosting",
      body: json({ title: "x" }),
    },
    ...malformedBodyCases(base),
    ...namespaceAccessCases(method, "/hosting", json({ title: "x" })),
  ];
};

export const updateHosting: OperationCases = {
  op: "updateHosting",
  cases: updateHostingCases("PATCH"),
};
