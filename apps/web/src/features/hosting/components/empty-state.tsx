import { useNamespace } from "@/hooks/use-namespace";
import { logEvent } from "@/lib/analytics";

import { Button } from "@agentset/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@agentset/ui/card";

import "@dnd-kit/core";

import { GlobeIcon, LockIcon, PaintbrushIcon } from "lucide-react";
import { toast } from "sonner";

import { useEnableHosting } from "../hooks";

export function EmptyState() {
  const namespace = useNamespace();

  const { enableHosting, isPending } = useEnableHosting({
    onSuccess: () => {
      logEvent("hosting_enabled", {
        namespaceId: namespace.id,
      });
      toast.success("Hosting enabled successfully");
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const handleSubmit = () => {
    enableHosting();
  };

  return (
    <div className="w-full rounded-md border border-border px-12 pt-24 pb-12">
      <div className="relative">
        <div className="flex flex-col items-center justify-center">
          <h1 className="text-4xl font-semibold"> Host Your AI Assistant</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Deploy your AI assistant to a custom domain and share it with your
            users
          </p>
        </div>

        <div className="mt-5 flex justify-center">
          <Button size="lg" isLoading={isPending} onClick={handleSubmit}>
            Enable
          </Button>
        </div>

        <div className="mt-24 grid grid-cols-1 gap-6 sm:grid-cols-3">
          <Card>
            <CardHeader>
              <GlobeIcon className="size-6 text-muted-foreground" />
              <CardTitle className="mt-3">Custom Domain</CardTitle>
              <CardDescription>
                Deploy your AI assistant to your own domain
              </CardDescription>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader>
              <LockIcon className="size-6 text-muted-foreground" />
              <CardTitle className="mt-3">Authentication</CardTitle>
              <CardDescription>
                Optional user authentication and access control
              </CardDescription>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader>
              <PaintbrushIcon className="size-6 text-muted-foreground" />
              <CardTitle className="mt-3">Custom Branding</CardTitle>
              <CardDescription>
                Maintain your brand identity with custom styling
              </CardDescription>
            </CardHeader>
          </Card>
        </div>
      </div>
    </div>
  );
}
