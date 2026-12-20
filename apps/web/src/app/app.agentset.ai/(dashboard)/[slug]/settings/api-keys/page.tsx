import ApiKeysPage from "@/features/api-keys/components/api-keys-page";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata("apiKeys");

export default function ApiKeysPageServer() {
  return <ApiKeysPage />;
}
