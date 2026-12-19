import { getHarnessConfig, getWorkerId } from "./config";

/** SRH token of this worker; each maps to its own Redis logical DB. */
export const workerRedisToken = (workerId = getWorkerId()) =>
  `srh_test_w${workerId % 32}`;

/** Runs one Redis command through the Upstash REST API (SRH). */
export const redisCommand = async <T = unknown>(
  command: (string | number)[],
  { token = workerRedisToken(), url = getHarnessConfig().srhUrl } = {},
): Promise<T> => {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(command),
  });
  const body = (await res.json()) as { result?: T; error?: string };
  if (!res.ok || body.error) {
    throw new Error(
      `redis ${String(command[0])} failed: ${body.error ?? res.status}`,
    );
  }
  return body.result as T;
};

export const flushWorkerRedis = () => redisCommand(["FLUSHDB"]);

export const getRedisJson = async <T = unknown>(key: string) => {
  const value = await redisCommand<string | null>(["GET", key]);
  return value === null ? null : (JSON.parse(value) as T);
};
