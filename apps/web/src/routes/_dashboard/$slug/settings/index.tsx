import SettingsPage from "@/features/organizations/components/org-settings-page";
import { pageHead } from "@/lib/seo";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_dashboard/$slug/settings/")({
  head: () => pageHead("settings"),
  component: SettingsPage,
});
