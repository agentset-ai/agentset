import { AgentsetApiError } from "../../errors";

export const hostingNotFound = () =>
  new AgentsetApiError({ code: "not_found", message: "Hosting not found" });

export const domainNotFound = () =>
  new AgentsetApiError({ code: "not_found", message: "Domain not found" });
