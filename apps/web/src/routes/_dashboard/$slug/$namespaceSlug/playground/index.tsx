import PlaygroundPage from "@/features/playground/components/playground-page";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
  "/_dashboard/$slug/$namespaceSlug/playground/",
)({
  component: PlaygroundPage,
});
