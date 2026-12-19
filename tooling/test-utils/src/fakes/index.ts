import { vi } from "vitest";

import {
  azureMock,
  cohereMock,
  engineProviders,
  googleMock,
  openaiMock,
  pineconeMock,
  turbopufferMock,
  voyageMock,
  zeroEntropyMock,
} from "./engine-providers";
import { fetchFake, installFetchFake } from "./fetch";
import { nextCacheFake, nextCacheMock } from "./next-cache";
import { posthogMock, posthogSink } from "./posthog";
import { nanoidFake, nanoidMock } from "./random";
import { resendMock, resendSink } from "./resend";
import { installS3Fake, s3Fake } from "./s3";
import { stripeFake, stripeMock } from "./stripe";
import { tinybirdFake, tinybirdHandler } from "./tinybird";
import { triggerRecorder, triggerSdkMock } from "./trigger";
import { vercelApiFake, vercelApiHandler } from "./vercel-api";
import { vercelFunctionsFake, vercelFunctionsMock } from "./vercel-functions";

export * from "./engine-providers";
export * from "./fetch";
export * from "./next-cache";
export * from "./posthog";
export * from "./random";
export * from "./resend";
export * from "./s3";
export * from "./s3-recorder";
export * from "./stripe";
export * from "./tinybird";
export * from "./trigger";
export * from "./upstash-redis";
export * from "./vercel-api";
export * from "./vercel-functions";

type Factory = (
  importOriginal: () => Promise<Record<string, unknown>>,
) => unknown;

/** Module specifier → fake implementation. */
export const fakeModules: Record<string, Factory> = {
  "@trigger.dev/sdk": triggerSdkMock,
  "@vercel/functions": vercelFunctionsMock,
  "next/cache": nextCacheMock,
  "posthog-node": posthogMock,
  "@turbopuffer/turbopuffer": turbopufferMock,
  "@pinecone-database/pinecone": pineconeMock,
  "@ai-sdk/azure": azureMock,
  "@ai-sdk/openai": openaiMock,
  "@ai-sdk/google": googleMock,
  "voyage-ai-provider": voyageMock,
  "cohere-ai": cohereMock,
  zeroentropy: zeroEntropyMock,
  stripe: stripeMock,
  resend: resendMock,
  nanoid: nanoidMock,
};

/**
 * Registers every fake for modules imported after this call (use before
 * `importForRegion`), routes S3 to memory and guards fetch.
 */
export const installFakes = () => {
  for (const [path, factory] of Object.entries(fakeModules)) {
    vi.doMock(path, factory as never);
  }
  installS3Fake();
  installFetchFake([vercelApiHandler, tinybirdHandler()]);
};

export const uninstallFakeModules = () => {
  for (const path of Object.keys(fakeModules)) vi.doUnmock(path);
};

/** Clears every recorder and in-memory store. */
export const resetFakes = () => {
  triggerRecorder.reset();
  vercelFunctionsFake.reset();
  nextCacheFake.reset();
  posthogSink.reset();
  engineProviders.reset();
  s3Fake.reset();
  stripeFake.reset();
  resendSink.reset();
  vercelApiFake.reset();
  tinybirdFake.reset();
  fetchFake.reset();
  nanoidFake.reset();
};
