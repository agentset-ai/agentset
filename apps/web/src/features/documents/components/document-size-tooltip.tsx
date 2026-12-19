"use client";

import { formatNumber } from "@/lib/utils";

import { cn } from "@agentset/ui/cn";
import { Tooltip, TooltipContent, TooltipTrigger } from "@agentset/ui/tooltip";
import { formatBytes } from "@agentset/utils";

type DocumentSizeTooltipProps = {
  totalCharacters: number;
  totalChunks: number;
  totalBytes?: number;
  totalTokens: number;
  children: React.ReactNode;
};

function DocumentSizeTooltip({
  totalCharacters,
  totalChunks,
  totalBytes,
  totalTokens,
  children,
}: DocumentSizeTooltipProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>

      <TooltipContent className="max-w-[360px] min-w-30">
        <DocumentSizeTooltipContent
          totalCharacters={totalCharacters}
          totalChunks={totalChunks}
          totalBytes={totalBytes}
          totalTokens={totalTokens}
        />
      </TooltipContent>
    </Tooltip>
  );
}

function DocumentSizeTooltipContent({
  totalCharacters,
  totalChunks,
  totalBytes,
  totalTokens,
}: Pick<
  DocumentSizeTooltipProps,
  "totalCharacters" | "totalChunks" | "totalBytes" | "totalTokens"
>) {
  const rows = [
    {
      label: "Characters",
      value: formatNumber(totalCharacters, "compact"),
    },
    {
      label: "Tokens",
      value: formatNumber(totalTokens, "compact"),
    },
    {
      label: "Chunks",
      value: formatNumber(totalChunks, "compact"),
    },
    {
      label: "Size",
      value: totalBytes ? formatBytes(totalBytes) : "-",
    },
  ];

  return (
    <div className="text-left text-xs">
      <table>
        <tbody>
          {rows.map((row, idx) => (
            <tr key={idx}>
              <td className="relative py-0.5">
                <span
                  className="truncate text-primary-foreground/70"
                  title={row.label}
                >
                  {row.label}
                </span>
              </td>
              <td
                className={cn(
                  "relative py-0.5 pl-3 font-mono whitespace-nowrap",
                )}
              >
                {row.value}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default DocumentSizeTooltip;
