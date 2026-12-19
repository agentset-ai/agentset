import type { AgenticTools } from "@/lib/agentic-search/tools";
import type { InferUITools, UIDataTypes, UIMessage } from "ai";

type MyMetadata = unknown;

// Create a new custom message type with your own metadata
export type MyUIMessage = UIMessage<
  MyMetadata,
  UIDataTypes,
  InferUITools<AgenticTools>
>;
