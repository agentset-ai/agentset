import ApiKeysPage from "@/features/api-keys/components/api-keys-page";
import { constructMetadata } from "@/lib/metadata";

export const metadata = constructMetadata({ title: "API Keys" });

export default function ApiKeysPageServer() {
  return <ApiKeysPage />;
}
