import { useState } from "react";
import { DeleteConfirmationDialog } from "@/components/delete-confirmation";
import { useNamespace } from "@/hooks/use-namespace";
import { logEvent } from "@/lib/analytics";
import {
  CopyIcon,
  DownloadIcon,
  EllipsisVerticalIcon,
  ExternalLinkIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";

import type { DataTableRow } from "@agentset/ui/data-table";
import { DocumentStatus } from "@agentset/db/enums";
import { Button } from "@agentset/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@agentset/ui/dropdown-menu";
import { prefixId } from "@agentset/utils";

import type { DocumentCol } from "./documents-columns";
import { useDeleteDocument, useFileDownloadUrl } from "../hooks";

export default function DocumentActions({
  row,
}: {
  row: DataTableRow<DocumentCol>;
}) {
  const namespace = useNamespace();
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const { isPending, deleteDocument } = useDeleteDocument({
    onSuccess: () => {
      logEvent("document_deleted", {
        documentId: row.original.id,
        namespaceId: namespace.id,
        status: row.original.status,
      });
      toast.success("Document queued for deletion");
      setDeleteDialogOpen(false);
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const { isPending: isDownloading, getDownloadUrl } = useFileDownloadUrl({
    onSuccess: ({ url }) => {
      window.open(url, "_blank");
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const handleCopy = async () => {
    await navigator.clipboard.writeText(prefixId(row.original.id, "doc_"));
    toast.success("Copied ID");
  };

  const handleDownload = () => {
    getDownloadUrl(row.original.id);
  };

  const handleDelete = () => {
    deleteDocument(row.original.id);
  };

  const documentName = row.original.name ?? row.original.id;

  const isDeleteDisabled =
    isPending ||
    row.original.status === DocumentStatus.DELETING ||
    row.original.status === DocumentStatus.QUEUED_FOR_DELETE;

  const source = row.original.source;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost">
            <EllipsisVerticalIcon className="size-4" />
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="center" className="min-w-36">
          <DropdownMenuItem onClick={handleCopy}>
            <CopyIcon className="size-4" />
            Copy ID
          </DropdownMenuItem>

          {source.type === "MANAGED_FILE" && (
            <DropdownMenuItem disabled={isDownloading} onClick={handleDownload}>
              <DownloadIcon className="size-4" />
              Download File
            </DropdownMenuItem>
          )}

          {source.type === "FILE" && (
            <DropdownMenuItem asChild>
              <a href={source.fileUrl} target="_blank" rel="noreferrer">
                <ExternalLinkIcon className="size-4" />
                Open File
              </a>
            </DropdownMenuItem>
          )}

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
        title="Delete document"
        description="This action cannot be undone. This will permanently delete the document and remove all associated chunks from the vector store."
        itemName={documentName}
        onConfirm={handleDelete}
        isLoading={isPending}
      />
    </>
  );
}
