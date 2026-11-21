import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import {
  InboxFilters,
  visibleInboxTabs,
  type InboxFiltersValue,
} from "@/components/inbox/InboxFilters";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    activeOrg: { orgId: "org-1", name: "Org", role: "manager", visibility_mode: "all" },
  }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  channelLabel: (c: { display_name: string }) => c.display_name,
  useChannelSessions: () => ({ data: [] }),
}));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [] }),
}));
// Contagens de 2 dígitos, como numa instalação viva: elas ALARGAM a aba, e é
// com elas que o corte foi medido.
vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({
    data: { fila: 47, automatico: 12, mine: 8, all: 130, closed: 25, archived: 9 },
  }),
}));

const VALUE: InboxFiltersValue = { tab: "ai", search: "", onlyUnread: false };

afterEach(cleanup);

function faixa(): HTMLElement {
  const list = screen.getByRole("tablist");
  expect(list, "a faixa de abas não renderizou").toBeTruthy();
  return list;
}

describe("faixa da Inbox — quebra em vez de esconder aba (#2745)", () => {
  it("a faixa tem `flex-wrap` — sem ele ela ROLA e a ponta direita fica atrás da seta", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(
      faixa().className.split(/\s+/),
      "`flex-wrap` sumiu da faixa: as abas voltam a rolar para fora da coluna em 1280px (#2745)",
    ).toContain("flex-wrap");
  });

  it("`gap-x-1` acompanha — é o que deixa 272px em 2 linhas em vez de 3", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    // Sem a folga de 4px, a coluna de 272px (o PADRÃO em 1280) quebra em 3
    // linhas / 106px; com ela, 2 linhas / 68px. Medido na sonda.
    expect(
      faixa().className.split(/\s+/),
      "`gap-x-1` sumiu: a faixa padrão em 1280px ganha uma terceira linha de abas (#2745)",
    ).toContain("gap-x-1");
  });

  it("as SEIS abas estão na faixa, com os rótulos inteiros", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    const abas = screen.getAllByRole("tab");
    expect(abas).toHaveLength(6);
    for (const rotulo of ["Automatic", "Queue", "Mine", "All", "Closed", "Archived"]) {
      expect(
        screen.getByRole("tab", { name: new RegExp(rotulo) }),
        `a aba "${rotulo}" não está na faixa`,
      ).toBeInTheDocument();
    }
  });

  it("quebrar a linha não muda o FILTRO: clicar em Arquivadas manda tab=archived", () => {
    const onChange = vi.fn();
    render(<InboxFilters value={VALUE} onChange={onChange} />);
    // A quebra é de layout; o valor continua o MESMO contrato de antes.
    // O Radix `TabsTrigger` aciona no `mousedown`, não no `click`.
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Archived/ }));
    expect(onChange).toHaveBeenCalledWith({ ...VALUE, tab: "archived" });
  });

  it("a ordem e os valores das abas não mudaram (#2498)", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    // `visibleInboxTabs` é a fonte da ORDEM do trabalho; a largura não se paga
    // reordenando nem renomeando.
    expect(visibleInboxTabs("manager", "all")).toEqual([
      "ai",
      "unassigned",
      "mine",
      "all",
      "closed",
      "archived",
    ]);
    expect(screen.getAllByRole("tab").map((a) => a.textContent?.replace(/\s+/g, ""))).toEqual([
      "Automatic12",
      "Queue47",
      "Mine8",
      "All130",
      "Closed25",
      "Archived9",
    ]);
  });
});
