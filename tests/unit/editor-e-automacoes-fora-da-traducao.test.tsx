import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/webhooks/useWebhookSources", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  usePipelines: () => ({ data: { data: [] } }),
}));

import { ActionForm } from "@/app/app/ai/followups/[id]/_components/forms/ActionForm";
import { CollectForm } from "@/app/app/ai/followups/[id]/_components/forms/CollectForm";
import { MatchReplyForm } from "@/app/app/ai/followups/[id]/_components/forms/MatchReplyForm";
import { NodePalette } from "@/app/app/ai/followups/[id]/_components/NodePalette";
import { ActionConfigForm, defaultActionConfig } from "@/app/app/webhooks/_components/ActionConfigForm";
import type { Idioma } from "@/lib/i18n/idiomas";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import { SeletorDeVariavel } from "@/components/variaveis/SeletorDeVariavel";
import { RESOLVEDORES } from "@/lib/variaveis/catalogo";

afterEach(cleanup);

function inIdioma(idioma: Idioma, child: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <IdiomaProvider locale={idioma}>{child}</IdiomaProvider>
    </QueryClientProvider>
  );
}

const ANSWER = { branches: [{ id: "br_1", label: "Yes", op: "contains", pattern: "sim" }], grace_timeout_ms: 3_600_000 };

describe("the editor response rule", () => {

  it("in Portuguese, as before", () => {
    render(inIdioma("en", <MatchReplyForm config={ANSWER as never} onChange={() => {}} />));
    expect(screen.getByPlaceholderText("text to match")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Add rule/ })).toBeTruthy();
    expect(screen.getByLabelText("Rule comparison 1")).toBeTruthy();
  });
});

describe("the labels that the screen passed through t() without being key", () => {
  const TEXT = { mode: "text", body: "Hola" };
  const QUESTION = { key: "confirma", label: "Confirma", type: "select", options: ["a", "b"], required: true, permite_correcao: true };


  it("in Portuguese, as before", () => {
    render(inIdioma("en", <ActionForm config={TEXT as never} onChange={() => {}} />));
    expect(screen.getAllByRole("combobox").map((c) => c.textContent)).toContain("Fixed text");
    cleanup();
    render(inIdioma("en", <CollectForm config={QUESTION as never} onChange={() => {}} />));
    expect(screen.getAllByRole("combobox").map((c) => c.textContent)).toContain("Choose from a list");
    cleanup();
    render(inIdioma("en", <NodePalette onAdd={() => {}} />));
    expect(screen.getByTestId("palette-add-internal_task").textContent).toContain("Internal reminder");
  });
});

const OPEN_SELECTOR = { es: "Insertar variable", pt: "Insert variable" } as const;


function itemSelector(token: string, label: string) {
  return screen.getByRole("button", {
    name: (name) => name.includes(token) && name.includes(label),
  });
}


function EmailWithBody() {
  const [action, setAction] = useState(() => defaultActionConfig("send_email"));
  return <ActionConfigForm action={action} onChange={setAction} />;
}

describe("the actions of an automation", () => {

  it("in Portuguese, as before", async () => {
    const user = userEvent.setup();
    render(inIdioma("en", <ActionConfigForm action={defaultActionConfig("add_tag")} onChange={() => {}} />));
    expect(screen.getByPlaceholderText("welcome, new-lead")).toBeTruthy();
    cleanup();
    render(inIdioma("en", <EmailWithBody />));
    await user.click(screen.getByRole("button", { name: OPEN_SELECTOR.pt }));
    expect(itemSelector("{{nome}}", "Contact's name, as it appears on file")).toBeTruthy();
    expect(itemSelector("{{telefone}}", "Contact's phone, as on file")).toBeTruthy();

    await user.click(itemSelector("{{nome}}", "Contact's name, as it appears on file"));
    const body = screen
      .getAllByRole("textbox")
      .find((field) => (field as HTMLTextAreaElement).value === "{{nome}}");
    expect(body).toBeTruthy();
  });

  it("the wildcard {{lead.*}} is just a hint and does not insert (it would go literally to the client); {{lead.title}}, like the old button, inserts", async () => {
    const user = userEvent.setup();
    render(inIdioma("en", <EmailWithBody />));
    await user.click(screen.getByRole("button", { name: OPEN_SELECTOR.pt }));
    const list = screen.getByRole("dialog", { name: OPEN_SELECTOR.pt });


    const hint = within(list).getByText(/\{\{lead\.nome_do_campo\}\}/);
    expect(hint).toBeTruthy();
    expect(within(list).queryByRole("button", { name: (name) => name.includes("{{lead.*}}") })).toBeNull();

    await user.click(hint);
    expect(
      screen.getAllByRole("textbox").some((field) => (field as HTMLTextAreaElement).value.includes("lead")),
    ).toBe(false);


    await user.click(itemSelector("{{lead.title}}", "Lead title"));
    const body = screen
      .getAllByRole("textbox")
      .find((field) => (field as HTMLTextAreaElement).value === "{{lead.title}}");
    expect(body).toBeTruthy();
  });

  it("no insertable item from the selector has `*`, in any source: the token would come out literal", async () => {
    const user = userEvent.setup();
    for (const source of RESOLVEDORES) {
      render(inIdioma("en", <SeletorDeVariavel fonte={source} onInserir={() => {}} />));
      await user.click(screen.getByRole("button", { name: OPEN_SELECTOR.pt }));
      const list = screen.getByRole("dialog", { name: OPEN_SELECTOR.pt });
      const items = within(list).queryAllByRole("button");
      expect(items.length, `a lista de ${source} abriu vazia`).toBeGreaterThan(0);
      expect(
        items.map((b) => b.textContent ?? "").filter((text) => text.includes("*")),
        `fonte ${source}`,
      ).toEqual([]);
      cleanup();
    }
  });
});

describe("the variable selector search", () => {
  it("typing without an accent finds the item accented, and typing with an accent finds the item without an accent", async () => {
    const user = userEvent.setup();
    render(inIdioma("en", <SeletorDeVariavel fonte="campanha" onInserir={() => {}} />));
    await user.click(screen.getByRole("button", { name: OPEN_SELECTOR.pt }));
    const list = screen.getByRole("dialog", { name: OPEN_SELECTOR.pt });
    const field = within(list).getByRole("textbox");
    const itemOfKey = (key: string) =>
      within(list)
        .getAllByRole("button")
        .find((button) => (button.textContent ?? "").includes(`{{${key}}}`));


    await user.type(field, "saudacao");
    expect(itemOfKey("saudacao")).toBeTruthy();


    await user.clear(field);
    await user.type(field, "saudação");
    expect(itemOfKey("saudacao")).toBeTruthy();
  });
});
