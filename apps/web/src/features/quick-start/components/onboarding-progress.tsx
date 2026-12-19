import { Link } from "@/lib/navigation";
import { CheckIcon } from "lucide-react";

import { cn } from "@agentset/ui/cn";
import { Skeleton } from "@agentset/ui/skeleton";

export type OnboardingStatus = "complete" | "current" | "upcoming";

const NamespaceOnboardingProgress = ({
  steps,
}: {
  steps: {
    name: string;
    description?: string;
    href?: string;
    status?: "complete" | "current" | "upcoming";
  }[];
}) => {
  return (
    <nav aria-label="Progress">
      <ol role="list" className="overflow-hidden">
        {steps.map((step, stepIdx) => {
          const Tag = step.href ? Link : "div";

          return (
            <li
              key={step.name}
              className={cn(
                stepIdx !== steps.length - 1 && "pb-10",
                "relative",
                step.href ? "hover:cursor-pointer hover:underline" : "",
              )}
            >
              {!step.status ? (
                <>
                  {stepIdx !== steps.length - 1 ? (
                    <Skeleton
                      aria-hidden="true"
                      className="absolute top-4 left-4 mt-0.5 -ml-px h-full w-0.5"
                    />
                  ) : null}
                  <Tag
                    href={step.href as string}
                    className="group relative flex items-start"
                  >
                    <span className="flex h-9 items-center">
                      <Skeleton className="size-8 rounded-full" />
                    </span>
                    <span
                      className={cn(
                        "ml-4 flex min-w-0 flex-col",
                        !step.description && "self-center",
                      )}
                    >
                      <span className="text-base font-medium">{step.name}</span>
                      {step.description && (
                        <span className="text-base text-muted-foreground">
                          {step.description}
                        </span>
                      )}
                    </span>
                  </Tag>
                </>
              ) : step.status === "complete" ? (
                <>
                  {stepIdx !== steps.length - 1 ? (
                    <div
                      aria-hidden="true"
                      className="absolute top-4 left-4 mt-0.5 -ml-px h-full w-0.5 bg-primary"
                    />
                  ) : null}
                  <Tag
                    href={step.href as string}
                    className="group relative flex items-start"
                  >
                    <span className="flex h-9 items-center">
                      <span className="relative z-10 flex size-8 items-center justify-center rounded-full bg-primary group-hover:bg-primary/80">
                        <CheckIcon
                          aria-hidden="true"
                          className="size-5 text-primary-foreground"
                        />
                      </span>
                    </span>
                    <span
                      className={cn(
                        "ml-4 flex min-w-0 flex-col",
                        !step.description && "self-center",
                      )}
                    >
                      <span className="text-base font-medium">{step.name}</span>
                      {step.description && (
                        <span className="text-base text-muted-foreground">
                          {step.description}
                        </span>
                      )}
                    </span>
                  </Tag>
                </>
              ) : step.status === "current" ? (
                <>
                  {stepIdx !== steps.length - 1 ? (
                    <div
                      aria-hidden="true"
                      className="absolute top-4 left-4 mt-0.5 -ml-px h-full w-0.5 bg-border"
                    />
                  ) : null}
                  <Tag
                    href={step.href as string}
                    aria-current="step"
                    className="group relative flex items-start"
                  >
                    <span aria-hidden="true" className="flex h-9 items-center">
                      <span className="relative z-10 flex size-8 items-center justify-center rounded-full border-2 border-primary bg-background">
                        <span className="size-2.5 rounded-full bg-primary" />
                      </span>
                    </span>
                    <span
                      className={cn(
                        "ml-4 flex min-w-0 flex-col",
                        !step.description && "self-center",
                      )}
                    >
                      <span className="text-base font-medium text-primary">
                        {step.name}
                      </span>
                      {step.description && (
                        <span className="text-base text-muted-foreground">
                          {step.description}
                        </span>
                      )}
                    </span>
                  </Tag>
                </>
              ) : (
                <>
                  {stepIdx !== steps.length - 1 ? (
                    <div
                      aria-hidden="true"
                      className="absolute top-4 left-4 mt-0.5 -ml-px h-full w-0.5 bg-border"
                    />
                  ) : null}
                  <Tag
                    href={step.href as string}
                    className="group relative flex items-start"
                  >
                    <span aria-hidden="true" className="flex h-9 items-center">
                      <span className="relative z-10 flex size-8 items-center justify-center rounded-full border-2 border-border bg-primary-foreground">
                        <span className="size-2.5 rounded-full bg-transparent group-hover:bg-border" />
                      </span>
                    </span>
                    <span
                      className={cn(
                        "ml-4 flex min-w-0 flex-col",
                        !step.description && "self-center",
                      )}
                    >
                      <span className="text-base font-medium text-muted-foreground">
                        {step.name}
                      </span>
                      {step.description && (
                        <span className="text-base text-muted-foreground">
                          {step.description}
                        </span>
                      )}
                    </span>
                  </Tag>
                </>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
};

export default NamespaceOnboardingProgress;
