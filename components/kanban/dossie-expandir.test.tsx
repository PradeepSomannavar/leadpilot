// components/kanban/dossie-expandir.test.tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { LeadDossier } from "./LeadDossier";
import type { Lead } from "@/lib/types/leads";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useUser: () => ({ id: "u1", is_platform_admin: false, support: false }),
  useActiveOrg: () => ({ role: "agent" }),
  usePermission: () => true,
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

vi.mock("@/hooks/leads/useContatosRelacionados", () => ({
  chaveDosContatosRelacionados: (leadId: string | null) => ["contatos-relacionados", leadId],
  useContatosRelacionados: () => ({ data: { data: [] }, isLoading: false, isError: false }),
}));
vi.mock("./ContatoDoNegocio", () => ({ ContatoDoNegocio: () => <div data-peca="contato" /> }));
vi.mock("./LeadFieldsForm", () => ({ LeadFieldsForm: () => <div data-peca="campos" /> }));
vi.mock("./RevisaoDoDocumento", () => ({ RevisaoDoDocumento: () => null }));
vi.mock("./TarefasDoNegocio", () => ({ TarefasDoNegocio: () => <div data-peca="tarefas" /> }));
vi.mock("./PropostasDoNegocio", () => ({ PropostasDoNegocio: () => null }));
vi.mock("./ConversaNoDossie", () => ({ ConversaNoDossie: () => null }));
vi.mock("./ScoreSlot", () => ({ ScoreSlot: () => null }));
vi.mock("./OwnerBadge", () => ({ OwnerBadge: () => null }));
vi.mock("./LeadTimeline", () => ({
  LeadTimeline: () => <ul data-peca="linha-do-tempo" />,
}));

const LEAD = {
  id: "lead-1",
  title: "Viagem Rio",
  contact_id: "contato-1",
  contact_phone: "+552199999999",
  value_cents: 250000,
  currency: "BRL",
  stage_id: "etapa-1",
  status: "open",
  score: null,
  conversa: null,
  owner_kind: null,
  owner_user_id: null,
  owner_agent_id: null,
  owner_agent: null,
  updated_at: "2026-11-08T12:00:00.000Z",
} as unknown as Lead;

function mount(options: { expandirHref?: string; onOpenChange?: (v: boolean) => void } = {}) {
  return render(
    <LeadDossier
      open
      onOpenChange={options.onOpenChange ?? (() => undefined)}
      lead={LEAD}
      pipelineId="funil-1"
      fieldDefs={[]}
      stageName="New"
      etapas={[
        { id: "etapa-1", name: "New" },
        { id: "etapa-2", name: "Closed" },
      ]}
      onMudarEtapa={() => undefined}
      expandirHref={options.expandirHref}
    />,
  );
}

describe("Expand button (#4151)", () => {
  it("Appears in the panel header and links to the deal page", () => {
    const href = "/app/leads/lead-1/pagina?voltar=%2Fapp%2Fpipelines%2Ffunil-1%3Ftag%3Dquente";
    mount({ expandirHref: href });

    const link = screen.getByTestId("dossie-expandir");
    expect(link).toHaveAttribute("href", href);
    expect(link).toHaveTextContent("Expand");
  });

  it("Does NOT appear without an address — list and calendar still use only the panel", () => {
    mount();

    expect(screen.queryByTestId("dossie-expandir")).toBeNull();
  });
});

describe("The drawer still opens and closes (#4151, regression)", () => {
  it("Mounts as a dialog and closing returns `false` to the opener", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    mount({ onOpenChange });

    const panel = await screen.findByRole("dialog");
    expect(panel).toHaveTextContent("Viagem Rio");
    expect(screen.getByText("Deal details")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
