import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const EMBEDDING_KEY = "test-embedding-key-1234";
const VECTOR_STORE_KEY = "test-vector-store-key-5678";

const NAMESPACE = {
  id: "ns_1",
  name: "Docs",
  slug: "docs",
  organizationId: "org_1",
  status: "ACTIVE",
  totalIngestJobs: 2,
  totalDocuments: 3,
  totalPages: 4,
  embeddingConfig: {
    provider: "OPENAI",
    model: "text-embedding-3-small",
    apiKey: EMBEDDING_KEY,
  },
  vectorStoreConfig: {
    provider: "TURBOPUFFER",
    apiKey: VECTOR_STORE_KEY,
    region: "aws-us-east-1",
  },
  fileStoreConfig: null,
};

const MASKED_CONFIGS = {
  embeddingConfig: {
    provider: "OPENAI",
    model: "text-embedding-3-small",
    apiKey: "••••1234",
  },
  vectorStoreConfig: {
    provider: "TURBOPUFFER",
    apiKey: "••••5678",
    region: "aws-us-east-1",
  },
};

afterEach(() => {
  vi.resetModules();
  vi.doUnmock("@/lib/auth");
  vi.doUnmock("@agentset/db/client");
  vi.doUnmock("@agentset/jobs");
  vi.doUnmock("@agentset/api/services/namespaces/validate");
  vi.doUnmock("@agentset/api/services/namespaces/cache");
  vi.doUnmock("@/hooks/use-namespace");
  vi.doUnmock("@/lib/utils");
  vi.doUnmock("@agentset/ui/ai/snippet");
});

const loadMask = () => import("@agentset/api/services/namespaces/mask");

describe("maskNamespaceSecrets", () => {
  it("masks provider keys and keeps the rest of the configs", async () => {
    const { maskNamespaceSecrets } = await loadMask();

    expect(maskNamespaceSecrets(NAMESPACE)).toEqual({
      ...NAMESPACE,
      ...MASKED_CONFIGS,
    });
  });

  it("leaves the given namespace untouched", async () => {
    const { maskNamespaceSecrets } = await loadMask();
    const namespace = structuredClone(NAMESPACE);

    maskNamespaceSecrets(namespace);

    expect(namespace).toEqual(NAMESPACE);
  });

  it("keeps configs without keys and empty configs as they are", async () => {
    const { maskNamespaceSecrets } = await loadMask();
    const namespace = {
      id: "ns_1",
      embeddingConfig: {
        provider: "MANAGED_OPENAI",
        model: "text-embedding-3-large",
      },
      vectorStoreConfig: { provider: "MANAGED_TURBOPUFFER" },
      fileStoreConfig: null,
    } as const;

    expect(maskNamespaceSecrets(namespace)).toEqual(namespace);
  });

  it("masks file store credentials", async () => {
    const { maskNamespaceSecrets } = await loadMask();

    expect(
      maskNamespaceSecrets({
        fileStoreConfig: {
          provider: "S3",
          bucket: "bucket",
          accessKeyId: "TESTACCESSKEYID0001",
          secretAccessKey: "test-secret-access-key-9999",
          endpoint: "https://s3.example.com",
          region: "us-east-1",
        },
      }),
    ).toEqual({
      fileStoreConfig: {
        provider: "S3",
        bucket: "bucket",
        accessKeyId: "••••0001",
        secretAccessKey: "••••9999",
        endpoint: "https://s3.example.com",
        region: "us-east-1",
      },
    });
  });

  it("doesn't add columns that weren't selected", async () => {
    const { maskNamespaceSecrets } = await loadMask();

    expect(maskNamespaceSecrets({ id: "ns_1", name: "Docs" })).toEqual({
      id: "ns_1",
      name: "Docs",
    });
  });

  it("masks short values completely", async () => {
    const { maskSecret, isMaskedSecret } = await loadMask();

    expect(maskSecret("abcd1234")).toBe("••••");
    expect(maskSecret("abcdefgh1234")).toBe("••••1234");
    expect(isMaskedSecret("••••1234")).toBe(true);
    expect(isMaskedSecret("abcd1234")).toBe(false);
    expect(isMaskedSecret(null)).toBe(false);
  });
});

describe("namespace page configs", () => {
  // The package sources are compiled with the classic JSX runtime here
  vi.stubGlobal("React", React);

  const renderPage = async (namespace: object) => {
    vi.resetModules();
    vi.doMock("@/hooks/use-namespace", () => ({
      useNamespace: () => ({ isLoading: false, ...namespace }),
    }));
    vi.doMock("@/lib/utils", () => ({ formatNumber: String }));
    vi.doMock("@agentset/ui/ai/snippet", () => ({
      CodeSnippet: ({ code }: { code: string }) =>
        React.createElement("code", null, code),
    }));

    const { default: NamespacePage } =
      await import("@/features/namespaces/components/namespace-page");
    return renderToStaticMarkup(React.createElement(NamespacePage));
  };

  it("shows masked configs with a note", async () => {
    const { maskNamespaceSecrets } = await loadMask();
    const html = await renderPage(maskNamespaceSecrets(NAMESPACE));

    expect(html).toContain("&quot;apiKey&quot;: &quot;••••1234&quot;");
    expect(html).toContain("&quot;apiKey&quot;: &quot;••••5678&quot;");
    expect(html).toContain("Credentials are masked.");
    expect(html).not.toContain(EMBEDDING_KEY);
    expect(html).not.toContain(VECTOR_STORE_KEY);
  });

  it("shows managed configs without the note", async () => {
    const html = await renderPage({
      ...NAMESPACE,
      embeddingConfig: {
        provider: "MANAGED_OPENAI",
        model: "text-embedding-3-large",
      },
      vectorStoreConfig: { provider: "MANAGED_TURBOPUFFER" },
    });

    expect(html).toContain("MANAGED_TURBOPUFFER");
    expect(html).not.toContain("Credentials are masked.");
  });
});
