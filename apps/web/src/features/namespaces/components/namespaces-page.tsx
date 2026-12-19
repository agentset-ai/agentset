"use client";

import { useState } from "react";
import CreateNamespaceDialog from "@/components/create-namespace";
import { useOrganization } from "@/hooks/use-organization";
import { Link } from "@/lib/navigation";
import { formatNumber } from "@/lib/utils";
import { useTRPC } from "@/trpc/react";
import { useQuery } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";

import { Button } from "@agentset/ui/button";
import { DataWrapper } from "@agentset/ui/data-wrapper";
import { Separator } from "@agentset/ui/separator";
import { Skeleton } from "@agentset/ui/skeleton";

import { NamespacesEmptyState } from "./namespaces-empty-state";

export default function DashboardPage() {
  const organization = useOrganization();
  const [open, setOpen] = useState(false);

  const trpc = useTRPC();
  const {
    data: namespaces,
    isLoading,
    error,
  } = useQuery(
    trpc.namespace.getOrgNamespaces.queryOptions({
      slug: organization.slug,
    }),
  );

  if (organization.isLoading) {
    return (
      <div className="flex h-full flex-col space-y-4 px-4 py-6 md:space-y-6 md:px-6 md:py-8">
        <div className="flex items-center justify-between">
          <div>
            <Skeleton className="mb-2 h-8 w-40" />
            <Skeleton className="h-5 w-64" />
          </div>
          <Skeleton className="h-10 w-32" />
        </div>
        <Separator />
        <div>
          <div className="mb-5 flex justify-end">
            <Skeleton className="h-9 w-40" />
          </div>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-40 rounded-lg" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  const createButton = (
    <Button onClick={() => setOpen(true)}>
      <PlusIcon className="size-4" />
      New Namespace
    </Button>
  );

  return (
    <>
      <CreateNamespaceDialog
        organization={organization}
        open={open}
        setOpen={setOpen}
      />

      <div className="mb-5 flex justify-end">{createButton}</div>

      <DataWrapper
        data={namespaces}
        isLoading={isLoading}
        error={error}
        loadingState={
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-40" />
            ))}
          </div>
        }
        emptyState={
          <NamespacesEmptyState onCreateClick={() => setOpen(true)} />
        }
      >
        {(namespaces) => (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {namespaces.map((namespace) => {
              const didNotFinishOnboarding =
                namespace.totalPlaygroundUsage === 0;
              return (
                <Link
                  key={namespace.id}
                  href={`/${organization.slug}/${namespace.slug}${didNotFinishOnboarding ? "/quick-start" : ""}`}
                  className="min-h-30 rounded-md border border-border p-6 transition-colors hover:bg-muted"
                >
                  <p className="font-medium">{namespace.name}</p>
                  <div className="mt-5 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <p>{formatNumber(namespace.totalPages, "compact")} pages</p>
                    <Separator
                      orientation="vertical"
                      className="h-4 shrink-0"
                    />
                    <p>
                      {formatNumber(namespace.totalDocuments, "compact")}{" "}
                      documents
                    </p>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </DataWrapper>
    </>
  );
}
