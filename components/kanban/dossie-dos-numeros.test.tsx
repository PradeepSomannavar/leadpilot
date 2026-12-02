// components/kanban/dossie-dos-numeros.test.tsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import type { Lead } from "@/lib/types/leads";

import { LeadDossier } from "./LeadDossier";

vi.mock("@/lib/api/client");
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
vi.mock("./ContatoDoNegocio", () => ({ ContatoDoNegocio: () => <div data-peca="contato" /> }));
vi.mock("./LeadFieldsForm", () => ({ LeadFieldsForm: () => <div data-peca="campos" /> }));
vi.mock("./TarefasDoNegocio", () => ({ TarefasDoNegocio: () => <div data-peca="tarefas" /> }));
vi.mock("./PropostasDoNegocio", () => ({ PropostasDoNegocio: () => null }));
vi.mock("./ConversaNoDossie", () => ({ ConversaNoDossie: () => null }));
vi.mock("./ScoreSlot", () => ({ ScoreSlot: () => null }));
vi.mock("./OwnerBadge", () => ({ OwnerBadge: () => null }));
vi.mock("./LeadTimeline", () => ({ LeadTimeline: () => null }));

const PRIMARY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SECOND = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const LEAD = {
  id: "lead-1",
  title: "Distribuidora — pedido do mês",
  contact_id: PRIMARY,
  contact_phone: "+5511999990000",
  value_cents: 250000,
  currency: "BRL",
  score: null,
  conversa: null,
  owner_kind: null,
  owner_user_id: null,
  owner_agent_id: null,
  owner_agent: null,
} as unknown as Lead;

const NUMBERS = {
  numeros: [
    { contact_id: PRIMARY, nome: "Dono da loja", telefone: "+5511999990000", papel: "principal", papel_do_vinculo: null },
    {
      contact_id: SECOND,
      nome: "Comprador",
      telefone: "+5511988887777",
      papel: "relacionado",
      papel_do_vinculo: "comprador",
    },
  ],
  conversas: [
    {
      id: "conv-segundo",
      contact_id: SECOND,
      previa: "manda o pedido",
      ultima_em: "2026-11-02T10:00:00.000Z",
      nao_lidas: 3,
    },
  ],
  ligacoes: [
    {
      id: "call-segundo",
      contact_id: SECOND,
      direcao: "outbound",
      atendida: false,
      em_andamento: false,
      comecou_em: "2026-11-02T09:00:00.000Z",
      duracao_ms: null,
      motivo_do_fim: "busy",
    },
  ],
};

const RELATED_ITEMS = {
  data: [
    {
      contact_id: SECOND,
      nome: "Comprador",
      papel: "comprador",
      anonimizado: false,
      telefone: "+5511988887777",
      conversa_id: "conv-segundo",
    },
  ],
};

function mount(relatedItems: unknown) {
  vi.mocked(apiClient.get).mockImplementation((async (url: string) => {
    if (url.includes("/contatos-relacionados")) return relatedItems;
    if (url.includes("/conversas-e-ligacoes")) return { data: NUMBERS };
    return { data: [] };
  }) as never);

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <LeadDossier open onOpenChange={() => undefined} lead={LEAD} pipelineId="funil-1" fieldDefs={[]} stageName="New" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe("The dossier shows conversations and calls from all numbers (#3669)", () => {
  it("⭐ The second number's conversation appears, not only the primary contact's", async () => {
    mount(RELATED_ITEMS);

    const section = await waitFor(() => {
      const inLocal = document.querySelector('[data-secao="numeros-do-negocio"]');
      expect(inLocal, "a seção dos números não está no DOM").not.toBeNull();
      return inLocal as HTMLElement;
    });

    const conversation = await waitFor(() => {
      const inLocal2 = section.querySelector("[data-conversa]");
      expect(inLocal2, "a conversa do 2º número não aparece no negócio").not.toBeNull();
      return inLocal2 as HTMLElement;
    });
    expect(conversation.getAttribute("data-conversa")).toBe("conv-segundo");
    expect(conversation.textContent).toContain("Comprador");
    expect(conversation.textContent).toContain("+5511988887777");
    expect(conversation.textContent).toContain("manda o pedido");
    expect(conversation.querySelector("a")?.getAttribute("href")).toBe("/app/inbox?id=conv-segundo");
  });

  it("⭐ The second number's call appears with its outcome", async () => {
    mount(RELATED_ITEMS);

    const call = await waitFor(() => {
      const inLocal3 = document.querySelector('[data-ligacao="call-segundo"]');
      expect(inLocal3, "a ligação do 2º número não aparece no negócio").not.toBeNull();
      return inLocal3 as HTMLElement;
    });
    expect(call.textContent).toContain("Comprador");
    expect(call.textContent).toContain("Made");
    expect(call.textContent).toContain("Not answered");
  });

  it("⭐ A deal WITHOUT a related person gains no section — nothing more, nothing less", async () => {
    mount({ data: [] });

    await waitFor(() => expect(apiClient.get).toHaveBeenCalled());
    await waitFor(() =>
      expect(vi.mocked(apiClient.get).mock.calls.some(([url]) => String(url).includes("/contatos-relacionados"))).toBe(
        true,
      ),
    );

    expect(document.querySelector('[data-secao="numeros-do-negocio"]')).toBeNull();
    expect(screen.queryByText("Conversations and calls from the numbers")).not.toBeInTheDocument();
    expect(document.querySelector('[data-secao="contato"]')).not.toBeNull();
    expect(document.querySelector('[data-secao="linha-do-tempo"]')).not.toBeNull();
  });

  it("The other-numbers route is called only when a related person exists", async () => {
    mount({ data: [] });

    await waitFor(() => expect(apiClient.get).toHaveBeenCalled());
    const callsLocal = vi.mocked(apiClient.get).mock.calls.map(([url]) => String(url));
    expect(callsLocal.some((u) => u.includes("/conversas-e-ligacoes"))).toBe(false);
  });
});
