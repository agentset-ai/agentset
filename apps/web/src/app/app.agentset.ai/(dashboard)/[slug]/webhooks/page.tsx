import WebhooksPageClient from "@/features/webhooks/components/webhooks-page";
import { constructMetadata } from "@/lib/metadata";

export const metadata = constructMetadata({ title: "Webhooks" });

export default function WebhooksPage() {
  return <WebhooksPageClient />;
}
