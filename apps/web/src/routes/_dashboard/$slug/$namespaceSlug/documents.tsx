import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import { ApiIngestModal } from "@/features/documents/components/api-ingest-modal";
import JobsPageClient from "@/features/documents/components/documents-page";
import { IngestModal } from "@/features/documents/components/ingest-modal";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
  "/_dashboard/$slug/$namespaceSlug/documents",
)({
  component: () => (
    <DashboardPageWrapper title="Documents" requireNamespace>
      <div className="mb-10 flex gap-2">
        <IngestModal />

        <ApiIngestModal />
      </div>

      <JobsPageClient />
    </DashboardPageWrapper>
  ),
});
