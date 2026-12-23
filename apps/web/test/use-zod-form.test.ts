import type { UseFormReturn } from "react-hook-form";
import { createElement } from "react";
import { useZodForm } from "@/hooks/use-zod-form";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { z } from "zod/v4";

const schema = z.object({ name: z.string().min(3) });
type Form = UseFormReturn<z.infer<typeof schema>>;

/** The form `useZodForm` returns, from a server render. */
const renderForm = (...args: Parameters<typeof useZodForm<typeof schema>>) => {
  let form: Form | undefined;
  const Probe = () => {
    form = useZodForm(...args);
    return null;
  };
  renderToStaticMarkup(createElement(Probe));
  return form!;
};

const nameError = async (form: Form) => {
  await form.trigger("name");
  return form.getFieldState("name").error?.message;
};

describe("useZodForm", () => {
  it("validates with the schema", async () => {
    const form = renderForm(schema, { defaultValues: { name: "ab" } });

    expect(await nameError(form)).toMatch(/>=3 characters/);
  });

  it("passes Zod 4 parse options to the schema", async () => {
    const form = renderForm(
      schema,
      { defaultValues: { name: "ab" } },
      { error: () => "Name is too short", reportInput: true },
      { mode: "sync" },
    );

    expect(await nameError(form)).toBe("Name is too short");
  });
});
