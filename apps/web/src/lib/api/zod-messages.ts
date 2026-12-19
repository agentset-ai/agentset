import { z } from "zod/v4";

const english = z.locales.en().localeError;

/** zod's default English message for an issue (finalized issues drop their input). */
const englishText = (issue: z.core.$ZodIssue, input?: unknown) => {
  const result = english({ ...issue, input } as z.core.$ZodRawIssue);
  return typeof result === "string" ? result : result?.message;
};

/**
 * Public 422 messages are API contract. zod 4.4+ reworded three of its
 * default English messages; this returns zod 4.3's wording for those and
 * leaves every other message (custom ones included) as it is:
 *
 * - discriminated union miss: "Invalid input" (4.6 lists the values)
 * - fixed length: "<=N" / ">=N" (4.6 says "exactly N")
 * - non-finite number: "received number" (4.6 says "received Infinity")
 */
export const zod43Message = (issue: z.core.$ZodIssue): string => {
  const { message } = issue;
  switch (issue.code) {
    case "invalid_union":
      if ("options" in issue && issue.options?.length) {
        if (message === englishText(issue)) return "Invalid input";
      }
      break;
    case "too_big":
    case "too_small":
      if (issue.exact && message === englishText(issue)) {
        return englishText({ ...issue, exact: false }) ?? message;
      }
      break;
    case "invalid_type":
      for (const input of [Infinity, -Infinity]) {
        if (message === englishText(issue, input)) {
          return englishText(issue, 0) ?? message;
        }
      }
      break;
  }
  return message;
};
