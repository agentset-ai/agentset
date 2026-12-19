import { getHarnessConfig } from "../config";
import { ensureTemplateDatabase } from "../pg";
import { redisCommand } from "../redis";

const HINT =
  "Start the test services first:\n" +
  "  source tooling/test-utils/scripts/wt-env.sh a   # your slot\n" +
  "  docker compose -f tooling/test-utils/compose.yml up -d --wait";

// SRH has no healthcheck, so `docker compose up --wait` returns as soon as the
// container starts, before it listens. Retry the first ping for a while.
const waitForSrh = async (url: string, timeoutMs = 30_000) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await redisCommand(["PING"], { token: "srh_test_w0", url });
      return;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
};

/**
 * Vitest globalSetup: checks the slot's services and builds the template
 * database once (rebuilt only when the migrations change).
 */
export default async function setup() {
  const config = getHarnessConfig();
  try {
    await waitForSrh(config.srhUrl);
  } catch (error) {
    throw new Error(
      `Redis REST (SRH) is not reachable at ${config.srhUrl} (slot ${config.slot}).\n${HINT}\n${String(error)}`,
    );
  }
  try {
    await ensureTemplateDatabase(config);
  } catch (error) {
    throw new Error(
      `Postgres is not reachable or migrations failed (${config.pgHost}:${config.pgPort}, slot ${config.slot}).\n${HINT}\n${String(error)}`,
    );
  }
}
