import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DiagnosticoDoContato } from "@/components/contacts/DiagnosticoDoContato";
import type { Contact } from "@/lib/types/contacts";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLocaleDeData: () => undefined }));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({ useUpdateContact: () => useUpdate }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: getContact } }));
const { mutateAsync, useUpdate, getContato: getContact } = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  useUpdate: { mutateAsync: vi.fn(), isPending: false },
  getContato: vi.fn(),
}));

const USER = "22222222-2222-4222-8222-222222222222";
const AGENT = "11111111-1111-4111-8111-111111111111";

function contact(custom_fields: Record<string, unknown>): Contact {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    organization_id: "44444444-4444-4444-8444-444444444444",
    name: "Padaria Exemplo",
    custom_fields,
    updated_at: "2026-11-14T12:00:00.000Z",
  } as unknown as Contact;
}

function paint(c: Contact, canEdit = true) {
  getContact.mockResolvedValue({ data: c });
  render(<DiagnosticoDoContato contato={c} podeEditar={canEdit} usuarioId={USER} />);
}

function body(): Record<string, unknown> {
  expect(mutateAsync).toHaveBeenCalledTimes(1);
  return (mutateAsync.mock.calls[0]?.[0] as { custom_fields: Record<string, unknown> }).custom_fields;
}

beforeEach(() => {
  vi.clearAllMocks();
  useUpdate.mutateAsync = mutateAsync;
  mutateAsync.mockResolvedValue({});
});

describe("Saving the diagnosis sends complete custom_fields", () => {
  it("⭐ link_* and organization fields return intact in PATCH", async () => {
    const user = userEvent.setup();
    const before = {
      link_instagram: "instagram.com/padaria",
      link_bio: "paginadelinks.exemplo.com/padaria",
      convenio: "Unimed",
      numero_de_filiais: 3,
      link_site: 42,
    };
    paint(contact(before));

    await user.type(screen.getByLabelText("Diagnostics"), "Sem cardápio online.");
    await user.type(screen.getByLabelText("Segment"), "Padaria");
    await user.click(screen.getByRole("button", { name: "Save diagnosis" }));

    const sent = body();
    expect(sent).toMatchObject({
      ...before,
      segmento: "Padaria",
      diag_resumo: "Sem cardápio online.",
      diag_por: `usuario:${USER}`,
    });
    expect(typeof sent.diag_em).toBe("string");
  });

  it("The bio link is editable here and enters as link_bio", async () => {
    const user = userEvent.setup();
    paint(contact({ convenio: "Unimed" }));

    await user.type(screen.getByLabelText("Link in bio"), "paginadelinks.exemplo.com/loja");
    await user.click(screen.getByRole("button", { name: "Save diagnosis" }));

    expect(body()).toEqual({ convenio: "Unimed", link_bio: "paginadelinks.exemplo.com/loja" });
  });

  it("Invalid CNPJ does not save and warns in the field", async () => {
    const user = userEvent.setup();
    paint(contact({}));

    await user.type(screen.getByLabelText("CNPJ"), "11.222.333/0001-00");
    await user.click(screen.getByRole("button", { name: "Save diagnosis" }));

    expect(mutateAsync).not.toHaveBeenCalled();
    expect(screen.getByText("Invalid tax ID (CNPJ).")).toBeTruthy();
  });

  it("Valid CNPJ is sent without a mask", async () => {
    const user = userEvent.setup();
    paint(contact({}));

    await user.type(screen.getByLabelText("CNPJ"), "11.222.333/0001-81");
    await user.click(screen.getByRole("button", { name: "Save diagnosis" }));

    expect(body()).toEqual({ documento_cnpj: "11222333000181" });
  });
});

describe("AI authorship badge", () => {
  it("⭐ Appears when diag_por belongs to an agent", () => {
    paint(contact({ diag_resumo: "Agenda com buracos.", diag_por: `agente:${AGENT}` }));
    expect(screen.getByText("Written by the AI")).toBeTruthy();
    expect(screen.getByLabelText("Diagnostics")).toHaveProperty("value", "Agenda com buracos.");
  });

  it("Does not appear when the team wrote it", () => {
    paint(contact({ diag_resumo: "Agenda com buracos.", diag_por: `usuario:${USER}` }));
    expect(screen.queryByText("Written by the AI")).toBeNull();
  });

  it("Also appears for read-only users", () => {
    paint(contact({ diag_resumo: "Agenda com buracos.", diag_por: `agente:${AGENT}` }), false);
    expect(screen.getByText("Written by the AI")).toBeTruthy();
  });
});

describe("Users without edit permission can only read", () => {
  it("Shows values without any form", () => {
    paint(contact({ segmento: "Padaria", diag_oferta: "Cardápio pelo WhatsApp." }), false);
    expect(screen.getByText("Padaria")).toBeTruthy();
    expect(screen.getByText("Cardápio pelo WhatsApp.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save diagnosis" })).toBeNull();
  });

  it("Reports when nothing is filled", () => {
    paint(contact({ convenio: "Unimed" }), false);
    expect(screen.getByText("Nothing filled in yet.")).toBeTruthy();
  });
});

describe("Saving rereads the record: values saved elsewhere do not disappear", () => {
  it("⭐ Links and diagnosis saved elsewhere after reading survive", async () => {
    const user = userEvent.setup();
    paint(contact({ convenio: "Unimed" }));
    getContact.mockResolvedValue({
      data: contact({
        convenio: "Unimed",
        link_site: "exemplo.com.br",
        diag_resumo: "Texto da IA.",
        diag_por: `agente:${AGENT}`,
      }),
    });

    await user.type(screen.getByLabelText("Team notes"), "Ligar depois das 14h.");
    await user.click(screen.getByRole("button", { name: "Save diagnosis" }));

    expect(getContact).toHaveBeenCalledWith("/api/v1/contacts/33333333-3333-4333-8333-333333333333");
    expect(body()).toEqual({
      convenio: "Unimed",
      link_site: "exemplo.com.br",
      diag_resumo: "Texto da IA.",
      diag_por: `agente:${AGENT}`,
      diag_observacoes: "Ligar depois das 14h.",
    });
  });

  it("⭐ Editing a link does not delete another link the screen cannot read", async () => {
    const user = userEvent.setup();
    paint(contact({ link_site: 42, convenio: "Unimed" }));

    await user.type(screen.getByLabelText("Link in bio"), "paginadelinks.exemplo.com/loja");
    await user.click(screen.getByRole("button", { name: "Save diagnosis" }));

    expect(body()).toEqual({
      link_site: 42,
      convenio: "Unimed",
      link_bio: "paginadelinks.exemplo.com/loja",
    });
  });

  it("Rereading failed: nothing is saved", async () => {
    const user = userEvent.setup();
    paint(contact({}));
    getContact.mockRejectedValue(new Error("rede"));

    await user.type(screen.getByLabelText("Segment"), "Padaria");
    await user.click(screen.getByRole("button", { name: "Save diagnosis" }));

    expect(mutateAsync).not.toHaveBeenCalled();
  });
});
