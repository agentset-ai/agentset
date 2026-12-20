import { DeleteOrgButton } from "@/features/organizations/components/delete-org-button";
import { pageHead } from "@/lib/seo";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_dashboard/$slug/settings/danger")({
  head: () => pageHead("organizationDanger"),
  component: DangerRoute,
});

function DangerRoute() {
  return (
    <>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-medium">Delete Organization</h2>
        <p className="text-sm text-muted-foreground">
          This action is irreversible.
        </p>
      </div>

      <div className="mt-8">
        <DeleteOrgButton />
      </div>
    </>
  );
}
