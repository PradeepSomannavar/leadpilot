// components/kanban/LeadDossier.test.tsx
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LeadDossier } from "./LeadDossier";
import { CHAVE_DAS_SECOES_RECOLHIDAS } from "./SecaoDoDossie";
import type { Lead } from "@/lib/types/leads";

const rowOfTime = vi.hoisted(() => ({ itens: [] as Array<{ id: string; type: string }> }));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (keyLocal: string) => keyLocal }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useUser: () => ({ id: "u1", is_platform_admin: false, support: false }),
  useActiveOrg: () => ({ role: "agent" }),
  usePermission: () => false,
}));
vi.mock("@/hooks/leads/useLeadTimeline", () => ({
  useLeadTimeline: () => ({
    itens: rowOfTime.itens,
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
vi.mock("./TarefasDoNegocio", () => ({ TarefasDoNegocio: () => <div data-peca="tarefas" /> }));
vi.mock("./PropostasDoNegocio", () => ({ PropostasDoNegocio: () => null }));
vi.mock("./ConversaNoDossie", () => ({ ConversaNoDossie: () => null }));
vi.mock("./ScoreSlot", () => ({ ScoreSlot: () => null }));
vi.mock("./OwnerBadge", () => ({ OwnerBadge: () => null }));
vi.mock("./LeadTimeline", () => ({
  LeadTimeline: ({ itens: items }: { itens: Array<{ id: string; type: string }> }) => (
    <ul data-peca="linha-do-tempo">
      {items.map((i) => (
        <li key={i.id} data-entrada={i.id} />
      ))}
    </ul>
  ),
}));

window.HTMLElement.prototype.scrollIntoView ??= () => undefined;

const LEAD = {
  id: "lead-1",
  title: "Viagem Rio",
  contact_id: "contato-1",
  contact_phone: "+5521999999999",
  value_cents: 250000,
  currency: "BRL",
  score: null,
  conversa: null,
  owner_kind: null,
  owner_user_id: null,
  owner_agent_id: null,
  owner_agent: null,
} as unknown as Lead;

function mountDossier(lead = LEAD) {
  return render(
    <LeadDossier
      open
      onOpenChange={() => undefined}
      lead={lead}
      pipelineId="funil-1"
      fieldDefs={[]}
      stageName="New"
    />,
  );
}

function orderOfSections(): string[] {
  return [...document.querySelectorAll("[data-secao]")].map((n) => n.getAttribute("data-secao")!);
}

function section(id: string): HTMLElement {
  const inLocal = document.querySelector(`[data-secao="${id}"]`);
  expect(inLocal, `a seção ${id} não está no DOM`).not.toBeNull();
  return inLocal as HTMLElement;
}

function entriesVisibleItems(): string[] {
  return [...document.querySelectorAll("[data-entrada]")].map((n) => n.getAttribute("data-entrada")!);
}

function sixActivities() {
  return ["a6", "a5", "a4", "a3", "a2", "a1"].map((id) => ({ id, type: "stage_changed" }));
}

it("Shows the deal's own campaign and omits absent account and keyword", () => {
  mountDossier({
    ...LEAD,
    source: "google_ads",
    source_metadata: { ad_platform: "google_ads", utm_campaign: "Pesquisa de verão" },
  });
  expect(screen.getByText("Pesquisa de verão")).toBeInTheDocument();
  expect(screen.queryByText("Google Ads account")).toBeNull();
  expect(screen.queryByText("Keyword")).toBeNull();
});

describe("Dossier section order (#3181)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    rowOfTime.itens = sixActivities();
  });

  it("⭐ Default order is contact, deal data, timeline", () => {
    mountDossier();

    expect(orderOfSections()).toEqual(["contato", "dados-do-negocio", "linha-do-tempo"]);

    const titles = orderOfSections().map((id) => section(id).querySelector("h3 button span")?.textContent);
    expect(titles).toEqual(["Contact", "Deal details", "Timeline"]);

    const fields = document.querySelector('[data-peca="campos"]');
    const timeline = document.querySelector('[data-peca="linha-do-tempo"]');
    expect(fields).not.toBeNull();
    expect(timeline).not.toBeNull();
    expect(fields!.compareDocumentPosition(timeline!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("All three sections start OPEN — without saved preferences, nobody hides content", () => {
    mountDossier();

    for (const id of ["contato", "dados-do-negocio", "linha-do-tempo"]) {
      expect(section(id).getAttribute("data-recolhida")).toBe("nao");
      const header = within(section(id)).getByRole("button");
      expect(header, `a seção ${id} não se anuncia aberta`).toHaveAttribute("aria-expanded", "true");
    }
    for (const component of ["contato", "campos", "tarefas", "linha-do-tempo"]) {
      expect(document.querySelector(`[data-peca="${component}"]`), `falta a peça ${component}`).not.toBeNull();
    }
  });
});

describe("Collapsed timeline (#3181)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    rowOfTime.itens = sixActivities();
  });

  it("⭐ Collapsed: at most 3 entries, the most recent, and view-all", async () => {
    window.localStorage.setItem(CHAVE_DAS_SECOES_RECOLHIDAS, JSON.stringify(["linha-do-tempo"]));

    mountDossier();

    await waitFor(() => expect(section("linha-do-tempo").getAttribute("data-recolhida")).toBe("sim"));

    expect(entriesVisibleItems()).toEqual(["a6", "a5", "a4"]);
    expect(entriesVisibleItems().length).toBeLessThanOrEqual(3);
    expect(within(section("linha-do-tempo")).getByRole("button", { name: "View all" })).toBeInTheDocument();
    expect(within(section("linha-do-tempo")).getByRole("button", { name: "Timeline" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("⭐ Open: ALL entries remain present", async () => {
    mountDossier();

    await waitFor(() => expect(entriesVisibleItems().length).toBe(6));
    expect(screen.queryByRole("button", { name: "View all" })).not.toBeInTheDocument();
  });

  it("View-all opens the section with the complete list", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(CHAVE_DAS_SECOES_RECOLHIDAS, JSON.stringify(["linha-do-tempo"]));
    mountDossier();

    const seeAll = await within(section("linha-do-tempo")).findByRole("button", { name: "View all" });
    await user.click(seeAll);

    expect(section("linha-do-tempo").getAttribute("data-recolhida")).toBe("nao");
    expect(entriesVisibleItems()).toHaveLength(6);
  });

  it("A short timeline does not invent an empty view-all", async () => {
    rowOfTime.itens = [{ id: "a1", type: "lead_created" }];
    window.localStorage.setItem(CHAVE_DAS_SECOES_RECOLHIDAS, JSON.stringify(["linha-do-tempo"]));
    mountDossier();

    await waitFor(() => expect(entriesVisibleItems()).toEqual(["a1"]));
    expect(screen.queryByRole("button", { name: "View all" })).not.toBeInTheDocument();
  });
});

describe("Collapsed state is REMEMBERED between renders (#3181)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    rowOfTime.itens = sixActivities();
  });

  it("⭐ Collapsing the timeline survives a second dossier", async () => {
    const user = userEvent.setup();
    const first = mountDossier();

    await user.click(within(section("linha-do-tempo")).getByRole("button", { name: "Timeline" }));
    expect(section("linha-do-tempo").getAttribute("data-recolhida")).toBe("sim");
    expect(JSON.parse(window.localStorage.getItem(CHAVE_DAS_SECOES_RECOLHIDAS) ?? "[]")).toContain(
      "linha-do-tempo",
    );
    first.unmount();

    mountDossier();
    await waitFor(() => expect(section("linha-do-tempo").getAttribute("data-recolhida")).toBe("sim"));
    expect(entriesVisibleItems()).toEqual(["a6", "a5", "a4"]);
  });

  it("Collapsing contact does not collapse other sections", async () => {
    const user = userEvent.setup();
    mountDossier();

    await user.click(within(section("contato")).getByRole("button", { name: "Contact" }));

    expect(section("contato").getAttribute("data-recolhida")).toBe("sim");
    expect(section("dados-do-negocio").getAttribute("data-recolhida")).toBe("nao");
    expect(section("linha-do-tempo").getAttribute("data-recolhida")).toBe("nao");
    expect(JSON.parse(window.localStorage.getItem(CHAVE_DAS_SECOES_RECOLHIDAS) ?? "[]")).toEqual(["contato"]);
  });

  it("Reopening a section is also remembered", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(CHAVE_DAS_SECOES_RECOLHIDAS, JSON.stringify(["contato", "linha-do-tempo"]));
    mountDossier();

    await waitFor(() => expect(section("contato").getAttribute("data-recolhida")).toBe("sim"));
    await user.click(within(section("contato")).getByRole("button", { name: "Contact" }));

    expect(section("contato").getAttribute("data-recolhida")).toBe("nao");
    expect(JSON.parse(window.localStorage.getItem(CHAVE_DAS_SECOES_RECOLHIDAS) ?? "[]")).toEqual([
      "linha-do-tempo",
    ]);
    expect(section("linha-do-tempo").getAttribute("data-recolhida")).toBe("sim");
  });

  it("Blocked storage in a private tab crashes neither the dossier nor the click", async () => {
    const user = userEvent.setup();
    const exceeds = () => {
      throw new Error("SecurityError");
    };
    for (const method of ["getItem", "setItem"] as const) {
      Object.defineProperty(window.localStorage, method, { value: exceeds, configurable: true });
    }

    try {
      mountDossier();
      await user.click(within(section("linha-do-tempo")).getByRole("button", { name: "Timeline" }));

      expect(section("linha-do-tempo").getAttribute("data-recolhida")).toBe("sim");
    } finally {
      for (const methodLocal of ["getItem", "setItem"] as const) {
        delete (window.localStorage as unknown as Record<string, unknown>)[methodLocal];
      }
    }
  });
});

describe("Deal fields remain reachable (#3181)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    rowOfTime.itens = sixActivities();
  });

  it("The edit-fields shortcut OPENS the collapsed section and mounts the form", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(CHAVE_DAS_SECOES_RECOLHIDAS, JSON.stringify(["dados-do-negocio"]));
    mountDossier();

    await waitFor(() => expect(section("dados-do-negocio").getAttribute("data-recolhida")).toBe("sim"));
    expect(document.querySelector('[data-peca="campos"]')).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Edit fields" }));

    expect(section("dados-do-negocio").getAttribute("data-recolhida")).toBe("nao");
    expect(within(section("dados-do-negocio")).getByRole("button", { expanded: true })).toBeInTheDocument();
  });
});
