import { useEffect, useMemo, useState } from "react";
import {
  useCreateNamespace,
  useOrganizationNamespacesCache,
} from "@/features/namespaces/hooks";
import { logEvent } from "@/lib/analytics";
import { useRouter } from "@/lib/navigation";
import { toast } from "sonner";

import type {
  CreateVectorStoreConfig,
  EmbeddingConfig,
} from "@agentset/validation";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@agentset/ui/dialog";
import { REGION_FEATURES, toSlug } from "@agentset/utils";

import CreateNamespaceDetailsStep from "./details-step";
import CreateNamespaceEmbeddingStep from "./embedding-step";
import CreateNamespaceSummaryStep from "./summary-step";
import CreateNamespaceVectorStoreStep from "./vector-store-step";

type Step = "details" | "summary" | "embeddings" | "vector-store";

// the recommended settings use a managed vector store, so without managed
// stores the dialog goes straight to customizing
const hasRecommendedSettings = REGION_FEATURES.managedVectorStores;

const STEPS: Record<
  Step,
  {
    title: string;
    description: string;
  }
> = {
  details: {
    title: "Create namespace",
    description: "Create a new namespace to start ingesting data.",
  },
  summary: {
    title: "New Namespace",
    description:
      "Use recommended settings or customize your namespace configuration.",
  },
  embeddings: {
    title: "Embeddings",
    description:
      "Choose an embedding model for your namespace. Note that you can't change the embedding model once the namespace is created.",
  },
  "vector-store": {
    title: "Vector Store",
    description:
      "Choose a vector store for your namespace. Note that you can't change the vector store once the namespace is created.",
  },
};

export default function CreateNamespaceDialog({
  organization,
  open,
  setOpen,
}: {
  organization: {
    id: string;
    slug: string;
    name: string;
    totalNamespaces: number;
  };
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const router = useRouter();
  const namespacesCache = useOrganizationNamespacesCache(organization);

  const [step, setStep] = useState<Step>("details");
  const [embeddingModel, setEmbeddingModel] = useState<EmbeddingConfig>();

  const defaultName = useMemo(() => {
    return organization.totalNamespaces === 0 ? "First Namespace" : "";
  }, [organization]);
  const defaultSlug = useMemo(() => toSlug(defaultName), [defaultName]);

  useEffect(() => {
    setName(defaultName);
    setSlug(toSlug(defaultName));
  }, [defaultName]);

  const [name, setName] = useState(defaultName);
  const [slug, setSlug] = useState(defaultSlug);

  const { isPending, createNamespace } = useCreateNamespace(organization, {
    onSuccess: (data) => {
      logEvent("namespace_created", {
        name: data.name,
        slug: data.slug,
        organizationId: organization.id,
        embeddingModel: data.embeddingConfig
          ? {
              provider: data.embeddingConfig.provider,
              model: data.embeddingConfig.model,
            }
          : null,
        vectorStore: data.vectorStoreConfig
          ? {
              provider: data.vectorStoreConfig.provider,
            }
          : null,
      });
      toast.success("Namespace created");
      setOpen(false);

      setName(defaultName);
      setSlug(defaultSlug);
      setEmbeddingModel(undefined);
      setStep("details");

      // the list carries stats the created namespace lacks: refetch it
      void namespacesCache.invalidate();
      router.push(`/${organization.slug}/${data.slug}/quick-start`);
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const onSubmit = async (vectorStore?: CreateVectorStoreConfig) => {
    await createNamespace({
      name: name,
      slug: slug,
      embeddingConfig: embeddingModel,
      vectorStoreConfig: vectorStore,
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(newOpen) => {
        if (isPending) return;
        setOpen(newOpen);
      }}
    >
      <DialogContent className="sm:max-w-xl" scrollableOverlay>
        <DialogHeader>
          <DialogTitle>{STEPS[step].title}</DialogTitle>
          <DialogDescription>{STEPS[step].description}</DialogDescription>
        </DialogHeader>

        {step === "details" ? (
          <CreateNamespaceDetailsStep
            defaultValues={{
              name,
              slug,
            }}
            onSubmit={(values) => {
              setName(values.name);
              setSlug(values.slug);
              setStep(hasRecommendedSettings ? "summary" : "embeddings");
            }}
          />
        ) : step === "summary" ? (
          <CreateNamespaceSummaryStep
            isLoading={isPending}
            onUseDefaults={() => onSubmit(undefined)}
            onCustomize={() => setStep("embeddings")}
            onBack={() => setStep("details")}
          />
        ) : step === "embeddings" ? (
          <CreateNamespaceEmbeddingStep
            defaultValues={embeddingModel ? { embeddingModel } : undefined}
            onSubmit={(values) => {
              setEmbeddingModel(values.embeddingModel ?? undefined);
              setStep("vector-store");
            }}
            onBack={() =>
              setStep(hasRecommendedSettings ? "summary" : "details")
            }
          />
        ) : (
          <CreateNamespaceVectorStoreStep
            isLoading={isPending}
            onSubmit={(values) => onSubmit(values.vectorStore)}
            onBack={() => setStep("embeddings")}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
