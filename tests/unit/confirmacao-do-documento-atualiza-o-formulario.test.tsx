
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";

import { LeadDossier } from "@/components/kanban/LeadDossier";
import type { Lead } from "@/lib/types/leads";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useUser: () => ({ id: "u1", is_platform_admin: false, support: false }),

  useActiveOrg: () => ({ role: "agent" }),
  usePermission: () => false,
}));
vi.mock("@/hooks/leads/useLeadTimeline", () => ({
  useLeadTimeline: () => ({
    itens: [],
    chegouAoVivo: new Set<string>(),
    isLoading: false,
    isError: false,
    realtimeStatus: "connected",
    seguranca: { divergencias: 0 },
  }),
}));

vi.mock("@/components/kanban/ContatoDoNegocio", () => ({ ContatoDoNegocio: () => null }));
vi.mock("@/components/kanban/TarefasDoNegocio", () => ({ TarefasDoNegocio: () => null }));
vi.mock("@/components/kanban/PropostasDoNegocio", () => ({ PropostasDoNegocio: () => null }));
vi.mock("@/components/kanban/ConversaNoDossie", () => ({ ConversaNoDossie: () => null }));
vi.mock("@/hooks/leads/useContatosRelacionados", () => ({
  chaveDosContatosRelacionados: (leadId: string | null) => ["contatos-relacionados", leadId],
  useContatosRelacionados: () => ({ data: { data: [] }, isLoading: false, isError: false }),
}));
vi.mock("@/components/kanban/ScoreSlot", () => ({ ScoreSlot: () => null }));
vi.mock("@/components/kanban/OwnerBadge", () => ({ OwnerBadge: () => null }));
vi.mock("@/components/kanban/LeadTimeline", () => ({ LeadTimeline: () => null }));



window.HTMLElement.prototype.scrollIntoView ??= () => undefined;

const LEAD = {
  id: "lead-1",
  title: "Viagem Rio",
  contact_id: "contato-1",
  contact_phone: null,
  value_cents: 250000,
  currency: "BRL",
  score: null,
  conversa: null,
  custom_fields: { medida: 0, localizador: "ANTES" },
  owner_kind: null,
  owner_user_id: null,
  owner_agent_id: null,
  owner_agent: null,
} as unknown as Lead;


const h = vi.hoisted(() => ({ mutateAsync: vi.fn(async (input: { leadId: string; patch: Record<string, unknown> }) => undefined) }));
vi.mock("@/hooks/kanban/useUpdateLead", () => ({
  useEditLead: () => ({ mutateAsync: h.mutateAsync, isPending: false }),
}));
vi.mock("@/components/inbox/ContactTagsEditor", () => ({ ContactTagsEditor: () => null }));
const FIELD_DEFS = [
  { key: "medida", label: "Medida do documento", type: "number" as const },
  { key: "localizador", label: "Localizador do card", type: "text" as const },
];

beforeEach(() => {
  h.mutateAsync.mockClear();
  let decided = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      decided = true;
      return new Response(JSON.stringify({ data: { decision: "accepted", campo: "medida", valor: 1.234 } }));
    }
    return new Response(JSON.stringify({ data: { propostas: decided ? [] : [{
      id: "p1", campo: "medida", rotulo: "Medida do documento", tipo: "number",
      valor_atual: 0, valor_proposto: 1.234, trecho: "Medida sintética: 1,234",
      documento: null, expires_at: "2099-01-01T00:00:00Z",
    }] } }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("confirming in the dossier updates the visible field without deleting another draft", () => {
  it("keeps the scale on the screen and the next Save only takes another edit", async () => {
    const user = userEvent.setup();
    render(<LeadDossier open onOpenChange={() => undefined} lead={LEAD}
      pipelineId="funil-1" fieldDefs={FIELD_DEFS} stageName="New" />);
    const number = screen.getByRole("spinbutton", { name: "Medida do documento" });
    const localizador = screen.getByRole("textbox", { name: "Localizador do card" });
    expect(number).toHaveValue(0);
    await user.clear(localizador);
    await user.type(localizador, "MANUAL456");
    await user.click(await screen.findByRole("button", { name: /^That's correct, save$/ }));

    await waitFor(() => expect(number).toHaveValue(1.234));
    expect(localizador).toHaveValue("MANUAL456");
    await user.click(screen.getByRole("button", { name: /^Save$/ }));
    await waitFor(() => expect(h.mutateAsync).toHaveBeenCalled());
    expect(h.mutateAsync.mock.calls[0]?.[0]).toMatchObject({
      patch: { custom_fields: { localizador: "MANUAL456" } },
    });
    expect(h.mutateAsync.mock.calls[0]?.[0]).not.toHaveProperty("patch.custom_fields.medida");
  });

  it("changing cards and coming back does not reapply an old confirmation to new data", async () => {
    const user = userEvent.setup();
    const props = { open: true, onOpenChange: () => undefined, pipelineId: "funil-1", fieldDefs: FIELD_DEFS, stageName: "New" };
    const { rerender } = render(<LeadDossier {...props} lead={LEAD} />);
    await user.click(await screen.findByRole("button", { name: /^That's correct, save$/ }));
    await waitFor(() => expect(screen.getByRole("spinbutton", { name: "Medida do documento" })).toHaveValue(1.234));
    rerender(<LeadDossier {...props} lead={{ ...LEAD, id: "outro-card", custom_fields: { medida: 7 } }} />);
    await waitFor(() => expect(screen.getByRole("spinbutton", { name: "Medida do documento" })).toHaveValue(7));
    rerender(<LeadDossier {...props} lead={{ ...LEAD, custom_fields: { medida: 5 } }} />);
    await waitFor(() => expect(screen.getByRole("spinbutton", { name: "Medida do documento" })).toHaveValue(5));
  });
});
