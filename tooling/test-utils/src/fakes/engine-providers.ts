/**
 * Deterministic stand-ins for the provider SDKs the engine talks to: an
 * in-memory vector store behind the Turbopuffer and Pinecone clients, fake
 * embedding models behind the AI SDK providers, and fake rerankers behind
 * Cohere and ZeroEntropy. The engine's own routing, region checks and result
 * mapping stay real.
 *
 * An API key containing "invalid" makes the provider call fail, like a
 * rejected key would.
 */
import { globalSlot } from "./state";

export interface ProviderCall {
  provider: string;
  op: string;
  [key: string]: unknown;
}

export interface VectorRow {
  id: string;
  text: string;
  vector?: number[];
  [attribute: string]: unknown;
}

const DIMENSIONS = 8;

/** Bag-of-words hash embedding: similar texts get similar vectors. */
export const embedText = (text: string): number[] => {
  const vector = Array.from({ length: DIMENSIONS }, () => 0);
  for (const token of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    let hash = 0;
    for (const char of token) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    vector[hash % DIMENSIONS]! += 1;
  }
  const norm = Math.hypot(...vector) || 1;
  return vector.map((v) => Math.round((v / norm) * 1e6) / 1e6);
};

const cosineDistance = (a: number[], b: number[]) => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  a.forEach((v, i) => {
    dot += v * (b[i] ?? 0);
    na += v * v;
    nb += (b[i] ?? 0) ** 2;
  });
  const cos = na && nb ? dot / Math.sqrt(na * nb) : 0;
  return Math.round((1 - cos) * 1e6) / 1e6;
};

const terms = (text: string) => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

const keywordScore = (query: string, text: string) => {
  const docTerms = terms(text);
  return terms(query).reduce(
    (score, term) => score + docTerms.filter((t) => t === term).length * 1.25,
    0,
  );
};

export const engineProviders = globalSlot("engineProviders", () => ({
  /** `turbopuffer:<namespace>` / `pinecone:<indexHost>:<namespace>` → rows */
  stores: new Map<string, VectorRow[]>(),
  /** Pinecone index dimension by index host (default 3072). */
  pineconeDimensions: new Map<string, number>(),
  calls: [] as ProviderCall[],
  reset() {
    this.stores.clear();
    this.pineconeDimensions.clear();
    this.calls = [];
  },
  seedTurbopuffer(namespace: string, rows: VectorRow[]) {
    this.stores.set(
      `turbopuffer:${namespace}`,
      rows.map((row) => ({
        ...row,
        vector: row.vector ?? embedText(row.text),
      })),
    );
  },
  seedPinecone(indexHost: string, namespace: string, rows: VectorRow[]) {
    this.stores.set(
      `pinecone:${indexHost}:${namespace}`,
      rows.map((row) => ({
        ...row,
        vector: row.vector ?? embedText(row.text),
      })),
    );
  },
}));

const rejectInvalidKey = (provider: string, apiKey: unknown) => {
  if (typeof apiKey === "string" && apiKey.includes("invalid")) {
    throw Object.assign(new Error(`${provider}: invalid API key`), {
      status: 401,
    });
  }
};

// ---------------------------------------------------------------- Turbopuffer

type TpufFilter =
  | [string, string, unknown]
  | [string, TpufFilter[]]
  | ["Not", TpufFilter];

const matchesFilter = (row: VectorRow, filter: unknown): boolean => {
  if (!filter) return true;
  const [a, b, c] = filter as [string, unknown, unknown];
  if (a === "And")
    return (b as TpufFilter[]).every((f) => matchesFilter(row, f));
  if (a === "Or") return (b as TpufFilter[]).some((f) => matchesFilter(row, f));
  if (a === "Not") return !matchesFilter(row, b);
  const value = row[a];
  switch (b) {
    case "Eq":
      return Array.isArray(value) ? value.includes(c) : value === c;
    case "NotEq":
      return value !== c;
    case "In":
      return (c as unknown[]).includes(value);
    case "NotIn":
      return !(c as unknown[]).includes(value);
    case "Gt":
      return (value as number) > (c as number);
    case "Gte":
      return (value as number) >= (c as number);
    case "Lt":
      return (value as number) < (c as number);
    case "Lte":
      return (value as number) <= (c as number);
    case "Contains":
      return Array.isArray(value) && value.includes(c);
    default:
      throw new Error(`turbopuffer fake: unsupported filter op ${String(b)}`);
  }
};

class TurbopufferNotFoundError extends Error {
  readonly status = 404;
}

class FakeTurbopufferNamespace {
  constructor(
    private readonly apiKey: string,
    readonly id: string,
  ) {}

  private rows() {
    const rows = engineProviders.stores.get(`turbopuffer:${this.id}`);
    if (!rows)
      throw new TurbopufferNotFoundError(`namespace ${this.id} not found`);
    return rows;
  }

  async query(params: Record<string, any>) {
    rejectInvalidKey("turbopuffer", this.apiKey);
    const [field, kind, value] = params.rank_by as [string, string, unknown];
    engineProviders.calls.push({
      provider: "turbopuffer",
      op: "query",
      namespace: this.id,
      rankBy: `${field}:${kind}`,
      topK: params.top_k,
      filters: params.filters ?? null,
      includeAttributes: params.include_attributes ?? null,
      excludeAttributes: params.exclude_attributes ?? null,
    });
    return { rows: this.rank(params, field, kind, value) };
  }

  private rank(
    params: Record<string, any>,
    field: string,
    kind: string,
    value: unknown,
  ) {
    const candidates = this.rows().filter((row) =>
      matchesFilter(row, params.filters),
    );
    const scored = candidates
      .map((row) => ({
        row,
        dist:
          kind === "BM25"
            ? keywordScore(String(value), row.text)
            : cosineDistance(
                value as number[],
                row.vector ?? embedText(row.text),
              ),
      }))
      .filter(({ dist }) => kind !== "BM25" || dist > 0)
      .sort((x, y) =>
        kind === "BM25"
          ? y.dist - x.dist || x.row.id.localeCompare(y.row.id)
          : x.dist - y.dist || x.row.id.localeCompare(y.row.id),
      )
      .slice(0, params.top_k);
    void field;
    return scored.map(({ row, dist }) => {
      const { vector: _vector, ...attributes } = row;
      const picked = params.include_attributes
        ? Object.fromEntries(
            (params.include_attributes as string[])
              .filter((key) => key in attributes)
              .map((key) => [key, attributes[key]]),
          )
        : attributes;
      return { ...picked, id: row.id, $dist: dist };
    });
  }

  async multiQuery({ queries }: { queries: Record<string, any>[] }) {
    return {
      results: await Promise.all(queries.map((q) => this.query(q))),
    };
  }

  async write(params: Record<string, any>) {
    rejectInvalidKey("turbopuffer", this.apiKey);
    engineProviders.calls.push({
      provider: "turbopuffer",
      op: "write",
      namespace: this.id,
      upserts: params.upsert_rows?.length ?? 0,
      deletes: params.deletes?.length ?? 0,
      deleteByFilter: params.delete_by_filter ?? null,
    });
    const key = `turbopuffer:${this.id}`;
    let rows = engineProviders.stores.get(key) ?? [];
    if (params.deletes)
      rows = rows.filter((r) => !params.deletes.includes(r.id));
    if (params.delete_by_filter) {
      rows = rows.filter((r) => !matchesFilter(r, params.delete_by_filter));
    }
    for (const upsert of params.upsert_rows ?? []) {
      rows = rows.filter((r) => r.id !== String(upsert.id));
      rows.push({
        ...upsert,
        id: String(upsert.id),
        text: String(upsert.text ?? ""),
      });
    }
    engineProviders.stores.set(key, rows);
    return { status: "OK", rows_affected: params.upsert_rows?.length ?? 0 };
  }

  async deleteAll() {
    rejectInvalidKey("turbopuffer", this.apiKey);
    engineProviders.calls.push({
      provider: "turbopuffer",
      op: "deleteAll",
      namespace: this.id,
    });
    if (!engineProviders.stores.delete(`turbopuffer:${this.id}`)) {
      throw new TurbopufferNotFoundError(`namespace ${this.id} not found`);
    }
    return { status: "OK" };
  }

  async hintCacheWarm() {
    rejectInvalidKey("turbopuffer", this.apiKey);
    engineProviders.calls.push({
      provider: "turbopuffer",
      op: "hintCacheWarm",
      namespace: this.id,
    });
    this.rows();
    return { status: "ACCEPTED" };
  }
}

export class FakeTurbopuffer {
  static NotFoundError = TurbopufferNotFoundError;

  constructor(readonly options: { apiKey: string; region?: string }) {}

  namespace(id: string) {
    return new FakeTurbopufferNamespace(this.options.apiKey, id);
  }
}

/** `vi.mock("@turbopuffer/turbopuffer", turbopufferMock)` */
export const turbopufferMock = () => ({
  Turbopuffer: FakeTurbopuffer,
  default: FakeTurbopuffer,
});

// ------------------------------------------------------------------- Pinecone

class PineconeNotFoundError extends Error {}

class FakePineconeIndex {
  constructor(
    private readonly apiKey: string,
    private readonly host: string,
    private readonly ns = "",
  ) {}

  namespace(ns: string) {
    return new FakePineconeIndex(this.apiKey, this.host, ns);
  }

  async describeIndexStats() {
    rejectInvalidKey("pinecone", this.apiKey);
    engineProviders.calls.push({
      provider: "pinecone",
      op: "describeIndexStats",
      host: this.host,
    });
    return {
      dimension: engineProviders.pineconeDimensions.get(this.host) ?? 3072,
      namespaces: {},
    };
  }

  async query(params: {
    topK: number;
    vector: number[];
    filter?: unknown;
    id?: string;
  }) {
    rejectInvalidKey("pinecone", this.apiKey);
    engineProviders.calls.push({
      provider: "pinecone",
      op: "query",
      host: this.host,
      namespace: this.ns,
      topK: params.topK,
      filter: params.filter ?? null,
    });
    const rows =
      engineProviders.stores.get(`pinecone:${this.host}:${this.ns}`) ?? [];
    return {
      matches: rows
        .map((row) => ({
          row,
          score:
            Math.round(
              (1 -
                cosineDistance(
                  params.vector,
                  row.vector ?? embedText(row.text),
                )) *
                1e6,
            ) / 1e6,
        }))
        .sort((x, y) => y.score - x.score || x.row.id.localeCompare(y.row.id))
        .slice(0, params.topK)
        .map(({ row, score }) => {
          const { id, vector: _vector, ...metadata } = row;
          return { id, score, metadata };
        }),
    };
  }

  async upsert(records: unknown[]) {
    engineProviders.calls.push({
      provider: "pinecone",
      op: "upsert",
      namespace: this.ns,
      count: records.length,
    });
  }

  async deleteMany(ids: unknown) {
    engineProviders.calls.push({
      provider: "pinecone",
      op: "deleteMany",
      namespace: this.ns,
      ids,
    });
  }

  async deleteAll() {
    engineProviders.calls.push({
      provider: "pinecone",
      op: "deleteAll",
      namespace: this.ns,
    });
  }
}

export class FakePinecone {
  constructor(readonly options: { apiKey: string }) {}

  index(_name: string, host: string) {
    return new FakePineconeIndex(this.options.apiKey, host);
  }
}

/** `vi.mock("@pinecone-database/pinecone", pineconeMock)` */
export const pineconeMock = () => ({
  Pinecone: FakePinecone,
  Errors: { PineconeNotFoundError },
});

// ----------------------------------------------------------------- Embeddings

const fakeEmbeddingModel = (
  provider: string,
  modelId: string,
  apiKey?: string,
) => ({
  specificationVersion: "v2" as const,
  provider,
  modelId,
  maxEmbeddingsPerCall: 2048,
  supportsParallelCalls: true,
  async doEmbed({ values }: { values: string[] }) {
    engineProviders.calls.push({
      provider,
      op: "embed",
      model: modelId,
      values: values.length,
    });
    rejectInvalidKey(provider, apiKey);
    return {
      embeddings: values.map((value) => embedText(String(value))),
      usage: {
        tokens: values.reduce((n, v) => n + terms(String(v)).length, 0),
      },
    };
  },
});

const embeddingProvider =
  (provider: string) =>
  (settings: { apiKey?: string } = {}) => ({
    textEmbeddingModel: (modelId: string) =>
      fakeEmbeddingModel(provider, modelId, settings.apiKey),
    embedding: (modelId: string) =>
      fakeEmbeddingModel(provider, modelId, settings.apiKey),
  });

/** `vi.mock("@ai-sdk/azure", azureMock)` and friends */
export const azureMock = () => ({
  createAzure: embeddingProvider("azure.embedding"),
});
export const openaiMock = () => ({
  createOpenAI: embeddingProvider("openai.embedding"),
});
export const googleMock = () => ({
  createGoogleGenerativeAI: embeddingProvider("google.embedding"),
});
export const voyageMock = () => ({
  createVoyage: embeddingProvider("voyage.embedding"),
});

// ------------------------------------------------------------------ Rerankers

const rerankScores = (query: string, documents: string[], topN?: number) =>
  documents
    .map((doc, index) => {
      const queryTerms = new Set(terms(query));
      const docTerms = new Set(terms(doc));
      const overlap = [...queryTerms].filter((t) => docTerms.has(t)).length;
      const score = queryTerms.size ? overlap / queryTerms.size : 0;
      return {
        index,
        score: Math.round((0.1 + 0.85 * score - index * 0.001) * 1e4) / 1e4,
      };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, topN ?? documents.length);

export class FakeCohereClientV2 {
  constructor(readonly options: { token: string; baseUrl?: string }) {}

  async rerank(params: {
    documents: string[];
    query: string;
    topN?: number;
    model: string;
  }) {
    engineProviders.calls.push({
      provider: "cohere",
      op: "rerank",
      model: params.model,
      baseUrl: this.options.baseUrl ?? null,
      topN: params.topN,
      documents: params.documents.length,
    });
    rejectInvalidKey("cohere", this.options.token);
    return {
      id: "rerank_test",
      results: rerankScores(params.query, params.documents, params.topN).map(
        (r) => ({
          index: r.index,
          relevanceScore: r.score,
        }),
      ),
      meta: {},
    };
  }
}

/** `vi.mock("cohere-ai", cohereMock)` */
export const cohereMock = () => ({ CohereClientV2: FakeCohereClientV2 });

export class FakeZeroEntropy {
  constructor(readonly options: { apiKey: string }) {}

  models = {
    rerank: async (params: {
      model: string;
      documents: string[];
      query: string;
      top_n?: number;
    }) => {
      engineProviders.calls.push({
        provider: "zeroentropy",
        op: "rerank",
        model: params.model,
        topN: params.top_n,
        documents: params.documents.length,
      });
      rejectInvalidKey("zeroentropy", this.options.apiKey);
      return {
        results: rerankScores(params.query, params.documents, params.top_n).map(
          (r) => ({
            index: r.index,
            relevance_score: r.score,
          }),
        ),
      };
    },
  };
}

/** `vi.mock("zeroentropy", zeroEntropyMock)` */
export const zeroEntropyMock = () => ({
  ZeroEntropy: FakeZeroEntropy,
  default: FakeZeroEntropy,
});
