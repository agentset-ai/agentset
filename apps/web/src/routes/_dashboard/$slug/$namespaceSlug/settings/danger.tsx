import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import { DeleteNamespaceButton } from "@/features/namespaces/components/delete-namespace-button";
import { pageHead } from "@/lib/seo";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
  "/_dashboard/$slug/$namespaceSlug/settings/danger",
)({
  head: () => pageHead("namespaceDanger"),
  component: () => (
    <DashboardPageWrapper title="Danger" requireNamespace>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-medium">Delete Namespace</h2>
        <p className="text-sm text-muted-foreground">
          This action is irreversible.
        </p>
      </div>

      <div className="mt-8">
        <DeleteNamespaceButton />
      </div>
    </DashboardPageWrapper>
  ),
});
