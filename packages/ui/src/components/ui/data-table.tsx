"use client";

import type { ColumnDef, Row, RowData, TableMeta } from "@tanstack/react-table";
import { tableFeatures, useTable } from "@tanstack/react-table";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./table";

// core features only: rows render as given (no sorting, selection or hidden
// columns)
const features = tableFeatures({});

export type { RowData };
export type DataTableFeatures = typeof features;
export type DataTableColumnDef<TData extends RowData> = ColumnDef<
  DataTableFeatures,
  TData
>;
export type DataTableRow<TData extends RowData> = Row<DataTableFeatures, TData>;
export type DataTableMeta<TData extends RowData> = TableMeta<
  DataTableFeatures,
  TData
>;

const noRows: never[] = [];

interface DataTableProps<TData extends RowData> {
  columns: DataTableColumnDef<TData>[];
  data?: TData[];
  isLoading?: boolean;
  meta?: DataTableMeta<TData>;
  emptyMessage?: string;
}

export function DataTable<TData extends RowData>({
  columns,
  data = noRows,
  isLoading,
  meta,
  emptyMessage = "No results.",
}: DataTableProps<TData>) {
  const table = useTable({ features, data, columns, meta });

  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => {
                return (
                  <TableHead key={header.id}>
                    {header.isPlaceholder ? null : (
                      <table.FlexRender header={header} />
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {isLoading ? (
            <TableRow>
              <TableCell colSpan={columns.length} className="h-24 text-center">
                Loading...
              </TableCell>
            </TableRow>
          ) : table.getRowModel().rows.length ? (
            table.getRowModel().rows.map((row) => (
              <TableRow key={row.id}>
                {row.getAllCells().map((cell) => (
                  <TableCell key={cell.id}>
                    <table.FlexRender cell={cell} />
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : (
            <TableRow>
              <TableCell colSpan={columns.length} className="h-24 text-center">
                {emptyMessage}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}
