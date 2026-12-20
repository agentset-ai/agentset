import { useMemo, useState } from "react";

import { SingleLanguageCodeBlock } from "@agentset/ui/ai/code-block";
import { Button } from "@agentset/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@agentset/ui/dialog";
import { Skeleton } from "@agentset/ui/skeleton";

import { useJobConfig } from "../hooks";

export function ConfigModal({ jobId }: { jobId: string }) {
  const [open, setOpen] = useState(false);
  const { config, isLoading } = useJobConfig(jobId, open);

  const configStr = useMemo(() => {
    if (isLoading) return null;

    if (!config) return "{}";
    return JSON.stringify(config, null, 2);
  }, [config, isLoading]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          View
        </Button>
      </DialogTrigger>

      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Job Config</DialogTitle>
        </DialogHeader>

        {configStr ? (
          <SingleLanguageCodeBlock
            code={configStr}
            language="json"
            header={false}
          />
        ) : (
          <Skeleton className="h-13 w-full" />
        )}
      </DialogContent>
    </Dialog>
  );
}
