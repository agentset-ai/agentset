import type { UseFormReturn } from "react-hook-form";
import { APP_DOMAIN, HOSTING_PREFIX } from "@/lib/constants";
import { ImageIcon } from "lucide-react";

import { canLoadImage } from "@agentset/utils";

import type { HostingFormValues } from "../hooks/use-hosting-form";

interface SocialShareCardProps {
  form: UseFormReturn<HostingFormValues>;
}

export function SocialShareCard({ form }: SocialShareCardProps) {
  const ogTitle = form.watch("ogTitle");
  const ogDescription = form.watch("ogDescription");
  const ogImage = form.watch("ogImage");
  const slug = form.watch("slug");
  const title = form.watch("title");

  const displayUrl = `${APP_DOMAIN}${HOSTING_PREFIX}${slug}`.replace(
    /https?:\/\//g,
    "",
  );

  return (
    <div className="max-w-sm overflow-hidden rounded-lg border bg-muted/30">
      {canLoadImage(ogImage) ? (
        <img
          src={ogImage}
          alt="Social preview"
          className="h-40 w-full bg-muted object-cover"
        />
      ) : (
        <div className="flex h-40 w-full items-center justify-center bg-muted">
          <div className="flex flex-col items-center gap-2 text-muted-foreground">
            <ImageIcon className="size-8" />
            <span className="text-xs">No image set</span>
          </div>
        </div>
      )}

      <div className="space-y-1.5 p-3">
        <div className="truncate text-xs text-muted-foreground">
          {displayUrl}
        </div>
        <div className="line-clamp-1 text-sm font-medium">
          {ogTitle || title || "Your Title Here"}
        </div>
        <div className="line-clamp-2 text-xs text-muted-foreground">
          {ogDescription ||
            "Your description will appear here when shared on social media..."}
        </div>
      </div>
    </div>
  );
}
