import { readFileSync } from "node:fs";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InboxFilters, visibleInboxTabs, type InboxFiltersValue } from "@/components/inbox/InboxFilters";
import type { ActiveOrg } from "@/lib/auth/types";

const activeOrgRef: { current: ActiveOrg | null } = { current: null };

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: activeOrgRef.current }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
  channelLabel: () => "canal",
}));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [] }),
}));
// Uma contagem POR ABA, para o caso de contadores poder acusar uma troca de
// chave: `automatico` é a da "Automático", `fila` é a da "Fila".
vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({
    data: { fila: 3, mine: 2, all: 5, automatico: 7, closed: 4, archived: 1 },
  }),
}));

const VALUE: InboxFiltersValue = { tab: "ai", search: "", onlyUnread: false };

/** O rótulo de cada aba, sem o contador que vem colado no `textContent`. */
function abasRenderizadas(): string[] {
  return screen
    .getAllByRole("tab")
    .map((el) => (el.textContent ?? "").replace(/\d+$/, "").trim());
}

beforeEach(() => {
  activeOrgRef.current = { orgId: "org-1", name: "Org", role: "manager", visibility_mode: "all" };
});
afterEach(cleanup);

describe("as seis abas, na ordem pedida pela #2498", () => {
  it("Automático, Fila, Minhas, Todas, Fechadas, Arquivadas — nessa ordem", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(abasRenderizadas()).toEqual([
      "Automatic",
      "Queue",
      "Mine",
      "All",
      "Closed",
      "Archived",
    ]);
  });

  it("os VALUES e os rótulos são os MESMOS de antes, só reordenados", () => {
    const fonte = readFileSync("components/inbox/InboxFilters.tsx", "utf8");
    const pares = [...fonte.matchAll(/\{\s*value:\s*"(\w+)",\s*label:\s*"([^"]+)"\s*\}/g)].map(
      ([, value, label]) => `${value}=${label}`,
    );
    expect(pares).toEqual([
      "ai=Automatic",
      "unassigned=Queue",
      "mine=Mine",
      "all=All",
      "closed=Closed",
      "archived=Archived",
    ]);
  });

  it("cada aba continua com o SEU contador (nada trocou de chave)", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(screen.getByRole("tab", { name: /^Automatic/ })).toHaveTextContent("7");
    expect(screen.getByRole("tab", { name: /^Queue/ })).toHaveTextContent("3");
    expect(screen.getByRole("tab", { name: /^Mine/ })).toHaveTextContent("2");
    expect(screen.getByRole("tab", { name: /^All/ })).toHaveTextContent("5");
    expect(screen.getByRole("tab", { name: /^Closed/ })).toHaveTextContent("4");
    expect(screen.getByRole("tab", { name: /^Archived/ })).toHaveTextContent("1");
  });
});

describe("só a ordem muda — as permissões continuam quem eram", () => {
  it("manager vê as seis, com 'Todas' no meio", () => {
    expect(visibleInboxTabs("manager", "all")).toEqual([
      "ai",
      "unassigned",
      "mine",
      "all",
      "closed",
      "archived",
    ]);
  });

  it("agent em modo own* segue SEM 'Todas' — e com as outras cinco na ordem nova", () => {
    // A regra de visão é filtrar, não reordenar: quem perde 'all' perde só ela,
    // e a ordem que sobra é a mesma que todo mundo vê.
    expect(visibleInboxTabs("agent", "own")).toEqual([
      "ai",
      "unassigned",
      "mine",
      "closed",
      "archived",
    ]);
  });

  it("agent com visibility 'all' tem as seis, 'Todas' na posição dela", () => {
    expect(visibleInboxTabs("agent", "all")).toEqual([
      "ai",
      "unassigned",
      "mine",
      "all",
      "closed",
      "archived",
    ]);
  });

  it("a aba ativa continua podendo ser QUALQUER uma das seis", () => {
    // A faixa é navegável por seta (`moveTab` anda pelo array): uma ordem nova
    // que embaralhasse os índices devolveria o operador à vizinha errada.
    render(<InboxFilters value={{ ...VALUE, tab: "closed" }} onChange={() => {}} />);
    const ativa = screen.getByRole("tab", { selected: true });
    expect(ativa.textContent ?? "").toMatch(/^Closed/);
  });
});
