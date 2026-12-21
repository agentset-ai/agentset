/**
 * The Trigger.dev project config both regions deploy (deploy.yml): tasks
 * run on Node 24, like the web functions (L5-11).
 */
import { describe, expect, it } from "vitest";

import config from "../trigger.config";

describe("trigger.config", () => {
  it("runs the tasks on node-24 with the task limits", () => {
    expect(config.runtime).toBe("node-24");
    expect(config.maxDuration).toBe(3600);
    expect(config.dirs).toEqual(["./src/tasks", "./src/cron"]);
  });
});
