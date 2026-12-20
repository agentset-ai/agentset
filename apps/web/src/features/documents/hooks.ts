"use client";

import { useState } from "react";
import { useCursorPagination } from "@/hooks/use-cursor-pagination";
import { useNamespace } from "@/hooks/use-namespace";
import { logEvent } from "@/lib/analytics";
import { trpcClient, useTRPC } from "@/trpc/react";
import {
  keepPreviousData,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";
import { toast } from "sonner";

import type { ChunksFile } from "@agentset/engine";
import type { IngestJobConfig, IngestJobPayload } from "@agentset/validation";
import { DocumentStatus, IngestJobStatus } from "@agentset/db/browser";
import { capitalize } from "@agentset/utils";

interface Callbacks<T = void> {
  onSuccess: (result: T) => void;
  onError: (error: { message: string }) => void;
}

const statusLabels = <T extends string>(statuses: T[]) =>
  statuses.map((status) => ({
    label: capitalize(status.split("_").join(" ")) as string,
    value: status,
  }));

const documentStatusLabels = statusLabels(Object.values(DocumentStatus));
const jobStatusLabels = statusLabels(Object.values(IngestJobStatus));

const PENDING_STATUSES: IngestJobStatus[] = [
  IngestJobStatus.BACKLOG,
  IngestJobStatus.QUEUED,
  IngestJobStatus.QUEUED_FOR_RESYNC,
  IngestJobStatus.QUEUED_FOR_DELETE,
  IngestJobStatus.PRE_PROCESSING,
  IngestJobStatus.PROCESSING,
  IngestJobStatus.DELETING,
  IngestJobStatus.CANCELLING,
];

/** Every cached page of the namespace's ingest jobs, refetched. */
const useInvalidateJobs = () => {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries(
      trpc.ingestJob.all.queryFilter({ namespaceId: namespace.id }),
    );
};

/** Every cached page of the namespace's documents, refetched. */
const useInvalidateDocuments = () => {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries(
      trpc.document.all.queryFilter({ namespaceId: namespace.id }),
    );
};

/** A page of the namespace's documents (of one job with `jobId`), by status. */
export function useDocuments(jobId?: string, enabled = true) {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const [statuses, _setStatuses] = useState<DocumentStatus[]>([]);
  const {
    cursor,
    cursorDirection,
    handleNext,
    handlePrevious,
    hasPrevious,
    reset,
  } = useCursorPagination();

  const { isLoading, data, refetch, isFetching } = useQuery(
    trpc.document.all.queryOptions(
      {
        namespaceId: namespace.id,
        ingestJobId: jobId,
        statuses: statuses.length > 0 ? statuses.join(",") : undefined,
        cursor,
        cursorDirection,
      },
      {
        placeholderData: keepPreviousData,
        refetchInterval: 15_000, // Refetch every 15 seconds
        enabled,
      },
    ),
  );

  const setStatuses = (statuses: DocumentStatus[]) => {
    _setStatuses(statuses);
    reset();
  };

  return {
    isLoading,
    isFetching,
    data,
    refetch,
    cursor,
    cursorDirection,
    handleNext,
    handlePrevious,
    hasPrevious,
    statuses,
    setStatuses,
    statusLabels: documentStatusLabels,
  };
}

/** A page of the namespace's ingest jobs, by status. */
export function useJobs(enabled: boolean) {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const [statuses, _setStatuses] = useState<IngestJobStatus[]>([]);
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const {
    cursor,
    cursorDirection,
    handleNext,
    handlePrevious,
    hasPrevious,
    reset,
  } = useCursorPagination();

  const { isLoading, data, refetch, isFetching } = useQuery(
    trpc.ingestJob.all.queryOptions(
      {
        namespaceId: namespace.id,
        statuses: statuses.length > 0 ? statuses.join(",") : undefined,
        cursor,
        cursorDirection,
      },
      {
        enabled,
        refetchInterval: 15_000, // Refetch every 15 seconds
        placeholderData: keepPreviousData,
      },
    ),
  );

  const setStatuses = (statuses: IngestJobStatus[]) => {
    _setStatuses(statuses);
    reset();
  };

  return {
    isLoading,
    isFetching,
    data,
    refetch,
    cursor,
    cursorDirection,
    handleNext,
    handlePrevious,
    hasPrevious,
    statuses,
    setStatuses,
    statusLabels: jobStatusLabels,
    expandedJobId,
    setExpandedJobId,
  };
}

/** Whether any of the namespace's jobs is still queued or running. */
export function useHasPendingJobs(enabled: boolean) {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const { data } = useQuery(
    trpc.ingestJob.all.queryOptions(
      {
        namespaceId: namespace.id,
        statuses: PENDING_STATUSES.join(","),
        perPage: 1,
      },
      {
        enabled,
        refetchInterval: 15_000, // Refetch every 15 seconds
        placeholderData: keepPreviousData,
      },
    ),
  );

  return data ? data.records.length > 0 : false;
}

/** Analytics event data from the job's config. */
function buildAnalyticsData(
  type: IngestJobPayload["type"],
  namespaceId: string,
  config?: IngestJobConfig | null,
  extra?: Record<string, unknown>,
) {
  return {
    type,
    namespaceId,
    chunkSize: config?.chunkSize,
    languageCode: config?.languageCode,
    mode: config?.mode,
    disableImageExtraction: config?.disableImageExtraction,
    disableImageCaptions: config?.disableImageCaptions,
    keepPagefooterInOutput: config?.keepPagefooterInOutput,
    keepPageheaderInOutput: config?.keepPageheaderInOutput,
    chartUnderstanding: config?.chartUnderstanding,
    hasMetadata: !!config?.metadata,
    ...extra,
  };
}

interface UseIngestOptions {
  type: IngestJobPayload["type"];
  onSuccess: () => void;
  extraAnalytics?: (values: unknown) => Record<string, unknown>;
}

/** Creates an ingest job in the namespace; the job lists refetch. */
export function useIngest({
  type,
  onSuccess,
  extraAnalytics,
}: UseIngestOptions) {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const invalidateJobs = useInvalidateJobs();

  const mutation = useMutation(
    trpc.ingestJob.ingest.mutationOptions({
      onSuccess: (job) => {
        logEvent(
          "document_ingested",
          buildAnalyticsData(
            type,
            namespace.id,
            job.config,
            extraAnalytics?.(job),
          ),
        );
        void invalidateJobs();
        onSuccess();
      },
    }),
  );

  return {
    ...mutation,
    namespace,
  };
}

/** Whether an ingest job is being created. */
export function useIsIngesting() {
  const trpc = useTRPC();
  return (
    useIsMutating({ mutationKey: trpc.ingestJob.ingest.mutationKey() }) > 0
  );
}

/** The config an ingest job was created with, once `enabled`. */
export function useJobConfig(jobId: string, enabled: boolean) {
  const trpc = useTRPC();
  const namespace = useNamespace();
  const { data, isLoading } = useQuery(
    trpc.ingestJob.getConfig.queryOptions(
      { jobId, namespaceId: namespace.id },
      { enabled },
    ),
  );
  return { config: data, isLoading };
}

/** Queues an ingest job's deletion; the job lists refetch. */
export function useDeleteJob({ onSuccess, onError }: Callbacks) {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const invalidateJobs = useInvalidateJobs();
  const { mutate, isPending } = useMutation(
    trpc.ingestJob.delete.mutationOptions({
      onSuccess: () => {
        onSuccess();
        void invalidateJobs();
      },
      onError,
    }),
  );
  return {
    deleteJob: (jobId: string) => mutate({ namespaceId: namespace.id, jobId }),
    isPending,
  };
}

/** Re-runs an ingest job; the job lists refetch. */
export function useReIngestJob({ onSuccess, onError }: Callbacks) {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const invalidateJobs = useInvalidateJobs();
  const { mutate, isPending } = useMutation(
    trpc.ingestJob.reIngest.mutationOptions({
      onSuccess: () => {
        onSuccess();
        void invalidateJobs();
      },
      onError,
    }),
  );
  return {
    reIngestJob: (jobId: string) =>
      mutate({ namespaceId: namespace.id, jobId }),
    isPending,
  };
}

/** Queues a document's deletion; the document lists refetch. */
export function useDeleteDocument({ onSuccess, onError }: Callbacks) {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const invalidateDocuments = useInvalidateDocuments();
  const { mutate, isPending } = useMutation(
    trpc.document.delete.mutationOptions({
      onSuccess: () => {
        onSuccess();
        void invalidateDocuments();
      },
      onError,
    }),
  );
  return {
    deleteDocument: (documentId: string) =>
      mutate({ namespaceId: namespace.id, documentId }),
    isPending,
  };
}

/** A short-lived download URL of a managed file document. */
export function useFileDownloadUrl({
  onSuccess,
  onError,
}: Callbacks<{ url: string }>) {
  const namespace = useNamespace();
  const trpc = useTRPC();
  const { mutate, isPending } = useMutation(
    trpc.document.getFileDownloadUrl.mutationOptions({ onSuccess, onError }),
  );
  return {
    getDownloadUrl: (documentId: string) =>
      mutate({ namespaceId: namespace.id, documentId }),
    isPending,
  };
}

/** A completed document's chunks file, once `enabled`. */
export function useDocumentChunks(documentId: string, enabled: boolean) {
  const namespace = useNamespace();
  return useQuery({
    queryKey: ["document-chunks", namespace.id, documentId],
    queryFn: async () => {
      // First fetch the presigned URL
      const urlResponse = await trpcClient.document.getChunksDownloadUrl.mutate(
        {
          documentId,
          namespaceId: namespace.id,
        },
      );

      if (!urlResponse.url) {
        throw new Error("Could not get chunks URL");
      }

      // Then fetch the chunks JSON
      const response = await fetch(urlResponse.url);
      if (!response.ok) {
        throw new Error("Failed to fetch chunks");
      }

      return (await response.json()) as ChunksFile;
    },
    enabled,
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

const uploadWithProgress = (
  url: string,
  file: File,
  {
    onProgress,
  }: {
    onProgress: (percent: number) => void;
  },
) => {
  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", file.type);

    // Track upload progress
    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) {
        const percentCompleted = Math.round((event.loaded * 100) / event.total);
        onProgress(percentCompleted);
      }
    });

    xhr.onload = () => {
      if (xhr.status < 300) {
        resolve(xhr.responseText);
      } else {
        reject(new Error(`Upload failed: ${xhr.responseText}`));
      }
    };

    xhr.onerror = () => {
      reject(new Error("Error during upload."));
    };

    xhr.send(file);
  });
};

/** Uploads files into the namespace through presigned PUTs, with progress. */
export function useUploadFiles({ namespaceId }: { namespaceId: string }) {
  const trpc = useTRPC();
  const { mutateAsync: getPresignedUrls } = useMutation(
    trpc.upload.getPresignedUrls.mutationOptions(),
  );

  const [uploadedFiles, setUploadedFiles] = useState<
    { key: string; name: string }[]
  >([]);

  const [progresses, setProgresses] = useState<Record<string, number>>({});
  const [isUploading, setIsUploading] = useState(false);

  async function onUpload(files: File[]) {
    setIsUploading(true);
    const newEntries: { name: string; key: string }[] = [];

    try {
      const presignResponses = await getPresignedUrls({
        namespaceId,
        files: files.map((file) => ({
          fileName: file.name,
          contentType: file.type,
          fileSize: file.size,
        })),
      });

      await Promise.all(
        presignResponses.map(async (presignResponse, i) => {
          const file = files[i]!;

          await uploadWithProgress(presignResponse.url, file, {
            onProgress: (percent) => {
              setProgresses((prev) => ({ ...prev, [file.name]: percent }));
            },
          });

          const newEntry = { name: file.name, key: presignResponse.key };
          newEntries.push(newEntry);
          setUploadedFiles((prev) => [...prev, newEntry]);
        }),
      );
    } catch (error) {
      toast.error(
        error instanceof TRPCClientError
          ? error.message
          : "Failed to upload file!",
      );
    } finally {
      setProgresses({});
      setIsUploading(false);
    }

    return newEntries;
  }

  return {
    onUpload,
    uploadedFiles,
    progresses,
    isUploading,
  };
}
