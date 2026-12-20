"use client";

import { RegionBadge } from "@/components/region-badge";
import { useOrganization } from "@/hooks/use-organization";
import { API_DOMAIN } from "@/lib/constants";

import { cn } from "@agentset/ui/cn";
import { DataTable } from "@agentset/ui/data-table";
import { isEuRegion } from "@agentset/utils";

import { useApiKeys } from "../hooks";
import { columns } from "./columns";
import CreateApiKey from "./create-api-key";

export default function ApiKeysPage() {
  const organization = useOrganization();

  if (!organization.isAdmin) {
    return <div>You are not authorized to view this page</div>;
  }

  return (
    <>
      <div
        className={cn(
          "mb-5 flex justify-end",
          isEuRegion && "items-center justify-between gap-4",
        )}
      >
        {isEuRegion && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <RegionBadge />
            Keys created here only work with {API_DOMAIN}
          </p>
        )}

        <CreateApiKey orgId={organization.id} />
      </div>

      <ApiKeysList orgId={organization.id} />
    </>
  );
}

function ApiKeysList({ orgId }: { orgId: string }) {
  const { data, isLoading } = useApiKeys(orgId);

  return <DataTable columns={columns} data={data} isLoading={isLoading} />;
}
