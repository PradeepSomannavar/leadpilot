import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { InboxFilters, type InboxFiltersValue } from "@/components/inbox/InboxFilters";
import type * as CanaisModule from "@/hooks/channels/useChannelSessions";
import type { ChannelSession } from "@/hooks/channels/useChannelSessions";
import type { ActiveOrg } from "@/lib/auth/types";

const activeOrgRef: { current: ActiveOrg | null } = { current: null };
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: activeOrgRef.current }),
}));
vi.mock("@/hooks/channels/useChannelSessions", async (original) => {
  const real = await original<typeof CanaisModule>();
  return { ...real, useChannelSessions: () => ({ data: [] as ChannelSession[] }) };
});
/** `undefined` = vocabulário em voo (ou chave nova) — não é "zero etiquetas". */
const tagsRef: { current: string[] | undefined } = { current: undefined };
const tagsDoContatoRef: { current: string[] | undefined } = { current: undefined };
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useConversationTagVocabulary: () => ({ data: tagsRef.current }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: tagsDoContatoRef.current }),
}));
vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({ data: { fila: 3, mine: 2, all: 5 } }),
}));

const VALUE: InboxFiltersValue = { tab: "unassigned", search: "", onlyUnread: false };
const GATILHO = "Filter by tag";

const gatilho = (comMenuAberto = false) =>
  screen.queryByRole("button", { name: GATILHO, ...(comMenuAberto ? { hidden: true } : {}) });

beforeEach(() => {
  // Radix Select em jsdom: o gatilho usa captura de ponteiro e o conteúdo rola
  // até o item — nenhum dos dois existe aqui.
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  activeOrgRef.current = { orgId: "org-1", name: "Org", role: "manager", visibility_mode: "all" };
  tagsRef.current = ["retorno"];
  tagsDoContatoRef.current = ["vip"];
});
afterEach(cleanup);

async function abreOMenu() {
  const user = userEvent.setup({ delay: null });
  const tela = render(<InboxFilters value={VALUE} onChange={() => {}} />);
  await user.click(screen.getByRole("button", { name: GATILHO }));
  expect(screen.getByRole("menuitemcheckbox", { name: /vip/ })).toBeInTheDocument();
  expect(screen.getByRole("menuitemcheckbox", { name: /retorno/ })).toBeInTheDocument();
  return tela;
}

describe("o menu de etiqueta aberto sobrevive à oscilação do vocabulário", () => {
  it("vocabulário voltando a INDEFINIDO não derruba o menu", async () => {
    const { rerender } = await abreOMenu();

    tagsRef.current = undefined;
    tagsDoContatoRef.current = undefined;
    rerender(<InboxFilters value={VALUE} onChange={() => {}} />);

    expect(gatilho(true)).toBeInTheDocument();
    expect(screen.getByRole("menuitemcheckbox", { name: /vip/ })).toBeInTheDocument();
  });

  it("vocabulário voltando VAZIO por um render não derruba o menu", async () => {
    const { rerender } = await abreOMenu();

    tagsRef.current = [];
    tagsDoContatoRef.current = [];
    rerender(<InboxFilters value={VALUE} onChange={() => {}} />);

    expect(gatilho(true)).toBeInTheDocument();
    expect(screen.getByRole("menuitemcheckbox", { name: /vip/ })).toBeInTheDocument();
  });
});

describe("não-regressão: o que a condicional protegia", () => {
  it("organização que nunca teve etiqueta não ganha um seletor morto", () => {
    tagsRef.current = [];
    tagsDoContatoRef.current = [];
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(gatilho()).not.toBeInTheDocument();
  });

  it("vocabulário em voo, sem nada conhecido ainda: gatilho em carregamento", () => {
    tagsRef.current = undefined;
    tagsDoContatoRef.current = undefined;
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(gatilho()).toBeInTheDocument();
  });

  it("filtro órfão mantém a válvula: o seletor aparece com a etiqueta que sumiu do vocabulário", () => {
    tagsRef.current = ["retorno"];
    tagsDoContatoRef.current = [];
    render(<InboxFilters value={{ ...VALUE, tag: "apagada" }} onChange={() => {}} />);
    expect(gatilho()).toBeInTheDocument();
  });

  it("filtro órfão de DUAS etiquetas também mantém a válvula (#1274)", () => {
    tagsRef.current = ["retorno"];
    tagsDoContatoRef.current = [];
    render(
      <InboxFilters value={{ ...VALUE, tag: ["retorno", "apagada"] }} onChange={() => {}} />,
    );
    expect(gatilho()).toBeInTheDocument();
  });
});

describe("o modo E/OU marca só o modo ativo (#1274)", () => {
  async function abreComDuas(tagMode?: "ou") {
    const user = userEvent.setup({ delay: null });
    render(
      <InboxFilters value={{ ...VALUE, tag: ["vip", "retorno"], tagMode }} onChange={() => {}} />,
    );
    await user.click(screen.getByRole("button", { name: GATILHO }));
    return {
      e: screen.getByRole("menuitemradio", { name: "All (AND)" }),
      ou: screen.getByRole("menuitemradio", { name: "Any (OR)" }),
    };
  }

  it("com OU ativo, só o OU está marcado", async () => {
    const { e, ou } = await abreComDuas("ou");
    expect(ou).toHaveAttribute("aria-checked", "true");
    expect(e).toHaveAttribute("aria-checked", "false");
  });

  it("sem modo (E, o padrão), só o E está marcado", async () => {
    const { e, ou } = await abreComDuas();
    expect(e).toHaveAttribute("aria-checked", "true");
    expect(ou).toHaveAttribute("aria-checked", "false");
  });
});
