import { CreateOrganizationPage } from "@/features/organizations/components/create-organization-page";
import { pageHead } from "@/lib/seo";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/create-organization")({
  head: () => pageHead("createOrganization"),
  component: CreateOrganizationPage,
});
