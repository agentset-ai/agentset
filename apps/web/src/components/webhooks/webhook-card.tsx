import { useOrganization } from "@/hooks/use-organization";
import { Link } from "@/lib/navigation";
import { WebhookIcon } from "lucide-react";

import type { WebhookProps } from "@agentset/webhooks";

import WebhookStatus from "./webhook-status";

interface WebhookCardProps {
  webhook: Omit<WebhookProps, "secret">;
}

export default function WebhookCard({ webhook }: WebhookCardProps) {
  const organization = useOrganization();

  return (
    <Link
      href={`/${organization.slug}/webhooks/${webhook.id}`}
      className="relative flex items-center gap-3 rounded-xl border bg-white px-5 py-4 transition-colors hover:bg-accent/40"
    >
      <div className="shrink-0 rounded-md border bg-muted p-2">
        <WebhookIcon className="size-5 text-muted-foreground" />
      </div>

      <div>
        <div className="flex items-center gap-2">
          <span className="font-semibold text-foreground">{webhook.name}</span>

          <WebhookStatus disabledAt={webhook.disabledAt} />
        </div>

        <p className="truncate text-sm text-muted-foreground">{webhook.url}</p>
      </div>
    </Link>
  );
}
