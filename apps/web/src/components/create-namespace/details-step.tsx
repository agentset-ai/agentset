import { useEffect, useMemo } from "react";
import { isNamespaceSlugTaken } from "@/features/namespaces/hooks";
import { useOrganization } from "@/hooks/use-organization";
import { useZodForm } from "@/hooks/use-zod-form";
import { z } from "zod/v4";

import { Button } from "@agentset/ui/button";
import { DialogFooter } from "@agentset/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@agentset/ui/form";
import { Input } from "@agentset/ui/input";
import { toSlug } from "@agentset/utils";

const createFormSchema = (organizationId: string) =>
  z.object({
    name: z.string().min(1),
    slug: z
      .string()
      .min(1)
      .trim()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .refine(
        async (value) => {
          if (value === "") return false;
          return !(await isNamespaceSlugTaken({ organizationId, slug: value }));
        },
        { message: "Slug is already taken" },
      ),
  });
type FormSchema = z.infer<ReturnType<typeof createFormSchema>>;

export default function CreateNamespaceDetailsStep({
  onSubmit,
  defaultValues,
}: {
  onSubmit: (values: FormSchema) => void;
  defaultValues: Partial<FormSchema>;
}) {
  const { id } = useOrganization();
  const formSchema = useMemo(() => createFormSchema(id), [id]);

  const form = useZodForm(
    formSchema,
    {
      reValidateMode: "onBlur",
      defaultValues: {
        name: "",
        slug: "",
        ...defaultValues,
      },
    },
    undefined,
    { mode: "async" },
  );

  const name = form.watch("name");
  const { formState, setValue } = form;
  useEffect(() => {
    if (!formState.touchedFields.slug) {
      setValue("slug", toSlug(name));
    }
  }, [name, formState, setValue]);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <div className="flex flex-col gap-6">
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Name</FormLabel>
                <FormControl>
                  <Input placeholder="Example" {...field} />
                </FormControl>

                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="slug"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Slug</FormLabel>
                <FormControl>
                  <Input placeholder="example" {...field} />
                </FormControl>

                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <DialogFooter>
          <Button type="submit" isLoading={formState.isValidating}>
            Next
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}
