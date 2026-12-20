import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  project: process.env.TRIGGER_PROJECT_ID!,
  runtime: "node-22",
  logLevel: "log",
  maxDuration: 3600,
  retries: {
    enabledInDev: false,
    default: {
      maxAttempts: 3,
      minTimeoutInMs: 1000,
      maxTimeoutInMs: 10000,
      factor: 2,
      randomize: true,
    },
  },
  build: {
    // installed in the image, not bundled (pg's optional native binding
    // stays out of the bundle); the tasks reach Postgres through Drizzle only
    external: ["pg"],
  },
  dirs: ["./src/tasks", "./src/cron"],
});
