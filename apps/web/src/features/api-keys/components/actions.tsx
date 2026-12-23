import { DeleteConfirmation } from "@/components/delete-confirmation";
import { EllipsisVerticalIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";

import type { DataTableRow } from "@agentset/ui/data-table";
import { Button } from "@agentset/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@agentset/ui/dropdown-menu";

import type { ApiKeyDef } from "./columns";
import { useDeleteApiKey } from "../hooks";

export function ApiKeyActions({ row }: { row: DataTableRow<ApiKeyDef> }) {
  const { deleteApiKey, isPending } = useDeleteApiKey(
    row.original.organizationId,
    {
      onSuccess: () => {
        toast.success("API key deleted");
      },
      onError: (error) => {
        toast.error(error.message);
      },
    },
  );

  const handleDelete = async () => {
    await deleteApiKey(row.original.id);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost">
          <EllipsisVerticalIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent>
        <DeleteConfirmation
          trigger={
            <DropdownMenuItem
              onSelect={(e) => e.preventDefault()}
              disabled={isPending}
            >
              <Trash2Icon className="size-4" />
              Delete
            </DropdownMenuItem>
          }
          title="Delete API Key"
          description={`Are you sure you want to delete the API key "${row.original.label}"? This action cannot be undone and will immediately revoke access for any applications using this key.`}
          onConfirm={handleDelete}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
