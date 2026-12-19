import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import ChunkExplorerPageClient from "@/features/playground/components/search-page";

export default function SearchPage() {
  return (
    <DashboardPageWrapper title="Search" requireNamespace>
      <ChunkExplorerPageClient />
    </DashboardPageWrapper>
  );
}
