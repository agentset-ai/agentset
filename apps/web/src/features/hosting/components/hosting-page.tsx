"use client";

import { Skeleton } from "@agentset/ui/skeleton";

import { useHosting } from "../hooks";
import { EmptyState } from "./empty-state";
import { HostingLayout } from "./hosting-layout";

export default function HostingPageClient() {
  const { data, isLoading, isNotFound, error } = useHosting();

  if (isLoading) {
    return <LoadingSkeleton />;
  }

  // not enabled yet (RT-C14)
  if (isNotFound) {
    return <EmptyState />;
  }

  if (!data) {
    return <p className="text-sm text-destructive">{error?.message}</p>;
  }

  return <HostingLayout data={data} />;
}

function LoadingSkeleton() {
  return (
    <div className="flex h-[calc(100dvh-(--spacing(16))-(--spacing(20)))] flex-col gap-6">
      <Skeleton className="h-14 w-full" />
      <div className="flex flex-1 gap-8">
        <div className="flex flex-1 flex-col gap-4 lg:flex-6">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-[200px] w-full" />
          <Skeleton className="h-[200px] w-full" />
        </div>
        <div className="hidden flex-4 lg:block">
          <Skeleton className="h-full w-full" />
        </div>
      </div>
    </div>
  );
}
