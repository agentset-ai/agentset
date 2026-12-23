import { useState } from "react";
import { DeleteConfirmationDialog } from "@/components/delete-confirmation";
import {
  CopyIcon,
  EllipsisVerticalIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";

import type { DataTableRow } from "@agentset/ui/data-table";
import { IngestJobStatus } from "@agentset/db/enums";
import { Button } from "@agentset/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@agentset/ui/dropdown-menu";
import { prefixId } from "@agentset/utils";

import type { JobCol } from "./columns";
import { useDeleteJob, useReIngestJob } from "../hooks";

export function JobActions({ row }: { row: DataTableRow<JobCol> }) {
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const { deleteJob, isPending: isDeletePending } = useDeleteJob({
    onSuccess: () => {
      toast.success("Job queued for deletion");
      setDeleteDialogOpen(false);
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const { reIngestJob, isPending: isReIngestPending } = useReIngestJob({
    onSuccess: () => {
      toast.success("Job re-ingestion started");
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const handleCopy = async () => {
    await navigator.clipboard.writeText(prefixId(row.original.id, "job_"));
    toast.success("Copied ID");
  };

  const handleDelete = () => {
    deleteJob(row.original.id);
  };

  const handleReIngest = () => {
    reIngestJob(row.original.id);
  };

  const jobName = row.original.name ?? row.original.id;

  const isDeleteDisabled =
    isDeletePending ||
    isReIngestPending ||
    row.original.status === IngestJobStatus.DELETING ||
    row.original.status === IngestJobStatus.QUEUED_FOR_DELETE;

  const isReIngestDisabled =
    isDeletePending ||
    isReIngestPending ||
    row.original.status === IngestJobStatus.PRE_PROCESSING ||
    row.original.status === IngestJobStatus.PROCESSING;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost">
            <EllipsisVerticalIcon className="size-4" />
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="center">
          <DropdownMenuItem onClick={handleCopy}>
            <CopyIcon className="size-4" />
            Copy ID
          </DropdownMenuItem>

          <DropdownMenuItem
            disabled={isReIngestDisabled}
            onClick={handleReIngest}
          >
            <RefreshCwIcon className="size-4" />
            Re-ingest
          </DropdownMenuItem>

          <DropdownMenuItem
            disabled={isDeleteDisabled}
            onClick={() => setDeleteDialogOpen(true)}
            variant="destructive"
          >
            <Trash2Icon className="size-4" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <DeleteConfirmationDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        title="Delete job"
        description="This action cannot be undone. This will permanently delete the ingest job and all associated documents from the vector store."
        itemName={jobName}
        onConfirm={handleDelete}
        isLoading={isDeletePending}
      />
    </>
  );
}
