import WebhooksPageClient from "@/features/webhooks/components/webhooks-page";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata("webhooks");

export default function WebhooksPage() {
  return <WebhooksPageClient />;
}
