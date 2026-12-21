import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import GetStartedClientPage from "@/features/quick-start/components/quick-start-page";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
  "/_dashboard/$slug/$namespaceSlug/quick-start",
)({
  component: () => (
    <DashboardPageWrapper title="Quick Start" requireNamespace>
      <div className="flex flex-col items-center justify-center gap-20 pt-20">
        <h1 className="text-4xl font-bold text-foreground">
          Create your first RAG pipeline
        </h1>

        <GetStartedClientPage />
      </div>
    </DashboardPageWrapper>
  ),
});
