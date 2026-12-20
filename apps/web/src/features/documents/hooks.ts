"use client";

import type { orpcClient } from "@/lib/orpc";
import type { InferClientOutputs } from "@orpc/client";
import { useState } from "react";
import { useCursorPagination } from "@/hooks/use-cursor-pagination";
import { useNamespace } from "@/hooks/use-namespace";
import { logEvent } from "@/lib/analytics";
import { useORPC } from "@/lib/orpc-provider";
import { ORPCError } from "@orpc/client";
import {
  keepPreviousData,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";

import type { ChunksFile } from "@agentset/engine";
import type { IngestJobConfig, IngestJobPayload } from "@agentset/validation";
import { DocumentStatus, IngestJobStatus } from "@agentset/db/browser";
import { capitalize } from "@agentset/utils";

type Outputs = InferClientOutputs<typeof orpcClient>["public"];

/** A job as the jobs table lists it (`job_` id, the public schema). */
export type IngestJobRow = Outputs["ingestJobs"]["list"]["data"][number];

/** A document as the documents table lists it (`doc_` id, the public schema). */
export type DocumentRow = Outputs["documents"]["list"]["data"][number];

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

/**
 * Every cached page of the namespace's ingest jobs, refetched (the key
 * matches the lists' `namespaceId` form: `useNamespace().id`).
 */
const useInvalidateJobs = () => {
  const namespace = useNamespace();
  const orpc = useORPC();
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: orpc.public.ingestJobs.list.key({
        input: { namespaceId: namespace.id },
      }),
    });
};

/** Every cached page of the namespace's documents, refetched. */
const useInvalidateDocuments = () => {
  const namespace = useNamespace();
  const orpc = useORPC();
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: orpc.public.documents.list.key({
        input: { namespaceId: namespace.id },
      }),
    });
};

/** A page of the namespace's documents (of one job with `jobId`), by status. */
export function useDocuments(jobId?: string, enabled = true) {
  const namespace = useNamespace();
  const orpc = useORPC();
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
    orpc.public.documents.list.queryOptions({
      input: {
        namespaceId: namespace.id,
        ingestJobId: jobId,
        statuses: statuses.length > 0 ? statuses.join(",") : undefined,
        cursor,
        cursorDirection,
      },
      placeholderData: keepPreviousData,
      refetchInterval: 15_000, // Refetch every 15 seconds
      enabled,
    }),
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
  const orpc = useORPC();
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
    orpc.public.ingestJobs.list.queryOptions({
      input: {
        namespaceId: namespace.id,
        statuses: statuses.length > 0 ? statuses.join(",") : undefined,
        cursor,
        cursorDirection,
      },
      enabled,
      refetchInterval: 15_000, // Refetch every 15 seconds
      placeholderData: keepPreviousData,
    }),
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
  const orpc = useORPC();
  const { data } = useQuery(
    orpc.public.ingestJobs.list.queryOptions({
      input: {
        namespaceId: namespace.id,
        statuses: PENDING_STATUSES.join(","),
        perPage: 1,
      },
      enabled,
      refetchInterval: 15_000, // Refetch every 15 seconds
      placeholderData: keepPreviousData,
    }),
  );

  return data ? data.data.length > 0 : false;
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

/**
 * Creates an ingest job in the namespace; the job lists refetch. A refusal
 * (over the plan's pages, RT-C7) toasts its message: `ingest` never rejects.
 */
export function useIngest({
  type,
  onSuccess,
  extraAnalytics,
}: UseIngestOptions) {
  const namespace = useNamespace();
  const orpc = useORPC();
  const invalidateJobs = useInvalidateJobs();

  const mutation = useMutation(
    orpc.public.ingestJobs.create.mutationOptions({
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
      onError: (error) => {
        toast.error(error.message);
      },
    }),
  );

  return {
    ingest: (input: Parameters<typeof mutation.mutateAsync>[0]) =>
      mutation.mutateAsync(input).then(
        () => undefined,
        () => undefined,
      ),
    isPending: mutation.isPending,
    namespace,
  };
}

/** Whether an ingest job is being created. */
export function useIsIngesting() {
  const orpc = useORPC();
  return (
    useIsMutating({
      mutationKey: orpc.public.ingestJobs.create.mutationKey(),
    }) > 0
  );
}

/** The config an ingest job was created with, once `enabled` (RT-C9). */
export function useJobConfig(jobId: string, enabled: boolean) {
  const orpc = useORPC();
  const namespace = useNamespace();
  const { data, isLoading } = useQuery(
    orpc.public.ingestJobs.get.queryOptions({
      input: { jobId, namespaceId: namespace.id },
      select: (job) => job.config,
      enabled,
    }),
  );
  return { config: data, isLoading };
}

/** Queues an ingest job's deletion; the job lists refetch. */
export function useDeleteJob({ onSuccess, onError }: Callbacks) {
  const namespace = useNamespace();
  const orpc = useORPC();
  const invalidateJobs = useInvalidateJobs();
  const { mutate, isPending } = useMutation(
    orpc.public.ingestJobs.delete.mutationOptions({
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
  const orpc = useORPC();
  const invalidateJobs = useInvalidateJobs();
  const { mutate, isPending } = useMutation(
    orpc.public.ingestJobs.reIngest.mutationOptions({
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
  const orpc = useORPC();
  const invalidateDocuments = useInvalidateDocuments();
  const { mutate, isPending } = useMutation(
    orpc.public.documents.delete.mutationOptions({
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
  const orpc = useORPC();
  const { mutate, isPending } = useMutation(
    orpc.public.documents.getFileDownloadUrl.mutationOptions({
      onSuccess,
      onError,
    }),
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
  const orpc = useORPC();
  return useQuery({
    queryKey: ["document-chunks", namespace.id, documentId],
    queryFn: async () => {
      // First fetch the presigned URL
      const urlResponse = await orpc.public.documents.getChunksDownloadUrl.call(
        { documentId, namespaceId: namespace.id },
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

/**
 * Uploads files into the namespace through presigned PUTs, with progress.
 * A refused presign (too large for the plan: 429, RT-C13) toasts its message.
 */
export function useUploadFiles({ namespaceId }: { namespaceId: string }) {
  const orpc = useORPC();
  const { mutateAsync: getPresignedUrls } = useMutation(
    orpc.public.uploads.createBatch.mutationOptions(),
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
        error instanceof ORPCError ? error.message : "Failed to upload file!",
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
