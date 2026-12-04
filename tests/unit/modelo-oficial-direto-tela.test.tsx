import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Auth from "@/hooks/auth/AuthProvider";

const h = vi.hoisted(() => ({
  post: vi.fn(),
  sync: vi.fn(),
  salvar: vi.fn(),
  toasts: [] as string[],
  localeDaOrg: null as string | null,


  semExemplo: false,
}));

vi.mock("@/hooks/auth/AuthProvider", async (original) => ({
  ...(await original<typeof Auth>()),
  useLocaleDaOrgAtiva: () => h.localeDaOrg,
}));

vi.mock("@/lib/api/client", () => ({ apiClient: { post: h.post } }));
vi.mock("sonner", () => ({
  toast: {
    success: (m: string) => h.toasts.push(`ok:${m}`),
    error: (m: string) => h.toasts.push(`erro:${m}`),
  },
}));
vi.mock("@/hooks/channels/useTemplates", () => ({
  useTemplates: () => ({
    isPending: false,
    data: {
      data: {
        waba: "WABA-1",
        templates: [
          {
            name: "boas_vindas",
            language: "pt_BR",
            status: "APPROVED",
            category: "UTILITY",
            rejectedReason: null,
            qualityScore: "GREEN",
            parameterFormat: "POSITIONAL",
            contractHash: "h",
            syncedAt: "2026-10-01T00:00:00.000Z",
            slots: [],
            previews: [] as unknown[],
            savedValues: {},
            components: [
              h.semExemplo
                ? { type: "BODY", text: "Olá {{1}}, seu pedido saiu." }
                : {
                    type: "BODY",
                    text: "Olá {{1}}, seu pedido saiu.",
                    example: { body_text: [["Ana"]] },
                  },
            ],
            daConexao: true,
          },
          {

            name: "pedido_do_parceiro",
            language: "es",
            status: "APPROVED",
            category: "UTILITY",
            rejectedReason: null,
            qualityScore: "GREEN",
            parameterFormat: "POSITIONAL",
            contractHash: "h2",
            syncedAt: "2026-10-01T00:00:00.000Z",
            slots: [],
            previews: [] as unknown[],
            savedValues: {},
            components: [{ type: "BODY", text: "Hola." }],
            daConexao: false,
          },
        ],
      },
    },
  }),
  useSyncTemplates: () => ({ mutateAsync: h.sync, isPending: false }),
  useSaveTemplateValues: () => ({ mutate: h.salvar, isPending: false }),
}));

import { TemplatesClient } from "@/components/connections/TemplatesClient";
import { ApiError } from "@/lib/api/types";



beforeEach(() => {
  vi.clearAllMocks();
  h.localeDaOrg = null;
  h.semExemplo = false;
});

function build() {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TemplatesClient />
    </QueryClientProvider>,
  );
}

describe("direct official channel screen — model management", () => {
  it("⭐ creates through the screen: the body comes out with `acao: criar` and the definition assembled", async () => {
    h.post.mockResolvedValue({ data: {} });
    build();

    fireEvent.click(screen.getByTestId("btn-criar-modelo"));
    const form = document.querySelector('[data-formulario-do-modelo="criar"]') as HTMLElement;
    expect(form).toBeTruthy();

    fireEvent.change(within(form).getByLabelText("Template name"), {
      target: { value: "pedido_saiu" },
    });
    fireEvent.change(within(form).getByLabelText("Content"), {
      target: { value: "Olá {{1}}, seu pedido saiu." },
    });
    fireEvent.change(within(form).getByLabelText("Value example 1"), {
      target: { value: "Ana" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Submit for review" }));

    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    const [url, bodyLocal] = h.post.mock.calls[0]!;

    expect(url).toBe("/api/v1/channels/templates");


    expect(bodyLocal).toMatchObject({ acao: "criar", name: "pedido_saiu", language: "pt_BR", category: "UTILITY" });
    const body = (bodyLocal.components as { type: string; text: string; example?: unknown }[]).find(
      (c) => c.type === "BODY",
    );
    expect(body?.text).toBe("Olá {{1}}, seu pedido saiu.");

    expect(body?.example).toEqual({ body_text: [["Ana"]] });
  });

  it("⭐ edit opens the form WITH the approved text and sends `acao: editar`", async () => {
    h.post.mockResolvedValue({ data: {} });
    build();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const form = document.querySelector('[data-formulario-do-modelo="editar"]') as HTMLElement;
    expect(form).toBeTruthy();
    const bodyLocal = within(form).getByLabelText("Content") as HTMLTextAreaElement;

    expect(bodyLocal.value).toBe("Olá {{1}}, seu pedido saiu.");

    expect((within(form).getByLabelText("Value example 1") as HTMLInputElement).value).toBe("Ana");

    fireEvent.click(within(form).getByRole("button", { name: "Save and submit for review" }));

    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    const bodySent = h.post.mock.calls[0]![1] as Record<string, unknown>;
    expect(bodySent).toMatchObject({ acao: "editar", name: "boas_vindas", language: "pt_BR" });

    expect(bodySent.category).toBeUndefined();
  });

  it("approved model WITHOUT example opens the edition warning which variable is missing, and only saves it afterwards", async () => {


    h.semExemplo = true;
    h.post.mockResolvedValue({ data: {} });
    build();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const form = document.querySelector('[data-formulario-do-modelo="editar"]') as HTMLElement;
    const save = within(form).getByRole("button", { name: "Save and submit for review" });

    expect(within(form).getByText(/Body variable 1 has no example\./)).toBeTruthy();
    expect((save as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(within(form).getByLabelText("Value example 1"), { target: { value: "Ana" } });
    expect(within(form).queryByText(/A variável 1 do corpo está sem exemplo/)).toBeNull();
    expect((save as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(save);
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
  });

  it("⭐ delete asks for confirmation and sends `acao: apagar`", async () => {
    h.post.mockResolvedValue({ data: {} });
    build();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const box = await screen.findByRole("alertdialog");
    expect(within(box).getByText(/boas_vindas/)).toBeTruthy();

    fireEvent.click(within(box).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    expect(h.post.mock.calls[0]![1]).toMatchObject({
      acao: "apagar",
      name: "boas_vindas",
      language: "pt_BR",
      confirmado: false,
    });
  });

  it("⭐ IN USE model keeps the box open, showing where it is", async () => {
    h.post.mockRejectedValue(
      new ApiError(409, "template_in_use", { usos: ["Follow-up «Remarketing»"] }, "req-1", "in use"),
    );
    build();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    let box = await screen.findByRole("alertdialog");
    fireEvent.click(within(box).getByRole("button", { name: "Delete" }));


    await waitFor(() => expect(screen.getByRole("alertdialog")).toBeTruthy());
    box = screen.getByRole("alertdialog");
    expect(within(box).getByText("Follow-up «Remarketing»")).toBeTruthy();

    expect(within(box).getByRole("button", { name: "Delete anyway" })).toBeTruthy();
  });

  it("⭐ the language of the new model is born in the language of the organization", () => {

    h.localeDaOrg = "en";
    build();

    fireEvent.click(screen.getByTestId("btn-criar-modelo"));
    const form = document.querySelector('[data-formulario-do-modelo="criar"]') as HTMLElement;
    expect((within(form).getByLabelText("Language") as HTMLSelectElement).value).toBe("en");
  });

  it("⭐ OTHER connection model appears without Editing or Deleting", () => {
    build();

    const cards = screen.getAllByTestId("template-card");
    expect(cards).toHaveLength(2);
    const [ofConnection, partner] = cards as [HTMLElement, HTMLElement];
    expect(within(ofConnection).getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(within(ofConnection).getByRole("button", { name: "Delete" })).toBeTruthy();
    expect(within(partner).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(within(partner).queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("stock line wraps on narrow screen instead of bursting width", () => {
    build();


    const actions = screen.getByTestId("btn-criar-modelo").parentElement as HTMLElement;
    expect(actions.className).toContain("flex-wrap");
    expect((actions.parentElement as HTMLElement).className).toContain("flex-wrap");
  });
});

describe("model initial language", () => {
  it("follows the organization's language and falls within the standard of the off-list product", async () => {
    const { initialDefinitionLanguage: idiomaInitialOfDefinition } = await import("@/lib/channels/template-conteudo");
    expect(idiomaInitialOfDefinition("pt-BR")).toBe("pt_BR");
    expect(idiomaInitialOfDefinition("es")).toBe("es");
    expect(idiomaInitialOfDefinition("es-PY")).toBe("es");
    expect(idiomaInitialOfDefinition("en")).toBe("en");
    expect(idiomaInitialOfDefinition("zh-CN")).toBe("pt_BR");
    expect(idiomaInitialOfDefinition(null)).toBe("pt_BR");
  });
});
