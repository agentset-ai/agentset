import type {
  DataTableColumnDef,
  DataTableMeta,
  RowData,
} from "@agentset/ui/data-table";
import { Button } from "@agentset/ui/button";
import { cn } from "@agentset/ui/cn";
import { DataTable } from "@agentset/ui/data-table";

interface PaginatedTableProps<T extends RowData> {
  columns: DataTableColumnDef<T>[];
  data?: {
    data: T[];
    pagination: {
      hasMore?: boolean;
      nextCursor?: string | null;
      prevCursor?: string | null;
    };
  };
  meta?: DataTableMeta<T>;
  isLoading: boolean;
  isDialog?: boolean;
  onNext?: ({ nextCursor }: { nextCursor?: string | null }) => void;
  onPrevious?: () => void;
  hasPrevious?: boolean;
  emptyMessage?: string;
}

export function PaginatedTable<T extends RowData>({
  columns,
  data,
  meta,
  isLoading,
  isDialog,
  onNext,
  onPrevious,
  hasPrevious,
  emptyMessage,
}: PaginatedTableProps<T>) {
  return (
    <div className="overflow-x-auto">
      <div className={cn("w-full", isDialog && "min-h-[450px]")}>
        <DataTable
          columns={columns}
          data={data?.data}
          isLoading={isLoading}
          meta={meta}
          emptyMessage={emptyMessage}
        />
      </div>

      <div className="mt-10 flex gap-4">
        <Button variant="outline" onClick={onPrevious} disabled={!hasPrevious}>
          Previous Page
        </Button>

        <Button
          variant="outline"
          onClick={() => onNext?.({ nextCursor: data?.pagination.nextCursor })}
          disabled={!data?.pagination.nextCursor}
        >
          Next Page
        </Button>
      </div>
    </div>
  );
}
