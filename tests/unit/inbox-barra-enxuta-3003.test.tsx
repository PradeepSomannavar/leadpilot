import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { ConversationHeader } from "@/components/inbox/ConversationHeader";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";

const state = vi.hoisted(() => ({
  auth: { user: { id: "u1", support: null, is_platform_admin: true } } as Record<string, unknown>,
  automaticoDaOrg: true as boolean | undefined,

  servidorDeVideo: "https://meet.exemplo.com.br" as string | null,
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => state.auth,
  usePermission: () => true,
}));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useReleaseConversation", () => ({
  useReleaseConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useCloseConversation", () => ({
  useCloseConversation: () => ({ mutate: vi.fn(), isPending: false }),
  useReopenConversation: () => ({ mutate: vi.fn(), isPending: false }),
  useArchiveConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useResumeAiAttendance", () => ({
  useResumeAiAttendance: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/usePauseAiAttendance", () => ({
  usePauseAiAttendance: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/contacts/usePersonalContact", () => ({
  useMarkPersonalContact: () => ({ mutate: vi.fn(), isPending: false }),
  useUnmarkPersonalContact: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useSnoozeConversation", () => ({
  useSnoozeConversation: () => ({
    snooze: { mutate: vi.fn(), isPending: false },
    cancel: { mutate: vi.fn(), isPending: false },
  }),
}));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({
  useAutomaticoAtivo: () => ({ data: state.automaticoDaOrg }),
}));
vi.mock("@/hooks/voice/useVoiceSessionStatus", () => ({
  useVoiceSessionStatus: () => ({ data: { configured: true, paired: true } }),
}));
vi.mock("@/components/voice/VoiceCallContext", () => ({
  useVoiceCall: () => ({ call: null, startCall: vi.fn() }),
}));
vi.mock("@/lib/video/jitsi", () => ({
  servidorDeVideo: () => state.servidorDeVideo,
  novaSala: () => "sala-de-teste",
  urlDaSala: (server: string | null, room: string) => (server ? `${server}/${room}` : null),
}));

vi.mock("@/hooks/inbox/useParticipantesDaConversa", () => ({
  useParticipantesDaConversa: () => ({ data: [] }),
  useConvidarParticipante: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useRemoverParticipante: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  chaveDosParticipantes: () => ["participantes"],
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));

vi.mock("@/components/kanban/OwnerBadge", () => ({ OwnerBadge: () => null }));
vi.mock("@/components/inbox/FaixaDaCarteira", () => ({ FaixaDaCarteira: () => null }));
vi.mock("@/components/inbox/ReassignDialog", () => ({ ReassignDialog: () => null }));
vi.mock("@/components/inbox/JanelaSelo", () => ({ JanelaSelo: () => null }));
vi.mock("@/components/inbox/ChannelLogo", () => ({ ChannelLogo: () => null }));

const ACTIONS = [
  { id: "buscar-na-conversa", rotulo: "Search this conversation" },
  { id: "acao-assumir", rotulo: "Take over" },
  { id: "acao-liberar", rotulo: "Release" },
  { id: "devolver-ao-automatico", rotulo: "Return to automatic" },
  { id: "acao-transferir", rotulo: "Transfer" },
  { id: "acao-fechar", rotulo: "Close" },
  { id: "acao-reabrir", rotulo: "Reopen" },
  { id: "acao-ver-contato", rotulo: "View contact" },
  { id: "acao-chamar", rotulo: "Call" },
  { id: "acao-reservar-servico", rotulo: "Book service" },
  { id: "btn-videochamada", rotulo: "Video" },
  { id: "convidar-participante", rotulo: "Invite" },
  { id: "pausar-o-automatico", rotulo: "Pause automatic" },
  { id: "ia-com-o-dono", rotulo: "AI with the owner" },
  { id: "acao-lembrar", rotulo: "Remind" },
  { id: "acao-arquivar", rotulo: "Archive" },
  { id: "marcar-pessoal", rotulo: "Mark as personal" },
  { id: "desmarcar-pessoal", rotulo: "Unmark personal" },
] as const;

const CONTACT = {
  id: "contato-1",
  display_name: "Fulana",
  name: null,
  phone_number: "5511999",
  tags: [],
  is_blocked: false,
  is_personal: false,
  is_anonymized: false,
  force_human: false,
};

interface Scenario {
  nome: string;
  conversa?: Record<string, unknown>;
  contato?: Record<string, unknown>;
  auth?: Record<string, unknown>;
  automaticoDaOrg?: boolean | undefined;
  servidorDeVideo?: string | null;

  visiveis: string[];

  noMenu: string[];
}

const QUEUE: Scenario = {
  nome: "fila — conversa aberta e sem dono",
  visiveis: ["buscar-na-conversa", "acao-assumir", "acao-transferir", "acao-fechar"],
  noMenu: [
    "acao-ver-contato",
    "acao-chamar",
    "acao-reservar-servico",
    "btn-videochamada",
    "convidar-participante",
    "acao-lembrar",
    "acao-arquivar",
    "marcar-pessoal",
  ],
};

const MY_TRAVADA: Scenario = {
  nome: "minha, com o automático calado — o estado que devolve as duas voltas",
  conversa: {
    assigned_to_user_id: "u1",
    assignee_kind: "user",
    bot_silenced_until: new Date(Date.now() + 10 * 60_000).toISOString(),
  },
  visiveis: [
    "buscar-na-conversa",
    "acao-liberar",
    "devolver-ao-automatico",
    "acao-transferir",
    "acao-fechar",
  ],
  noMenu: [
    "acao-ver-contato",
    "acao-chamar",
    "acao-reservar-servico",
    "btn-videochamada",
    "convidar-participante",
    "ia-com-o-dono",
    "acao-lembrar",
    "acao-arquivar",
    "marcar-pessoal",
  ],
};

const CLOSED: Scenario = {
  nome: "encerrada — o par Fechar/Reabrir vira Reabrir, e adiar sai de cena",
  conversa: { status: "closed" },
  visiveis: ["buscar-na-conversa", "acao-assumir", "acao-reabrir"],
  noMenu: [
    "acao-ver-contato",
    "acao-chamar",
    "acao-reservar-servico",
    "btn-videochamada",
    "convidar-participante",
    "acao-arquivar",
    "marcar-pessoal",
  ],
};

const WITH_OWNER_AUTO_OF_PE: Scenario = {
  nome: "com dono e o automático de pé — pausar é gesto PRÓPRIO aqui",
  conversa: { assigned_to_user_id: "u2", assignee_kind: "user" },
  visiveis: ["buscar-na-conversa", "acao-assumir", "acao-transferir", "acao-fechar"],
  noMenu: [
    "acao-ver-contato",
    "acao-chamar",
    "acao-reservar-servico",
    "btn-videochamada",
    "convidar-participante",
    "pausar-o-automatico",
    "ia-com-o-dono",
    "acao-lembrar",
    "acao-arquivar",
    "marcar-pessoal",
  ],
};

const PERSONAL: Scenario = {
  nome: "contato marcado como pessoal — o par do menu inverte",
  contato: { is_personal: true },
  visiveis: ["buscar-na-conversa", "acao-assumir", "acao-transferir", "acao-fechar"],
  noMenu: [
    "acao-ver-contato",
    "acao-chamar",
    "acao-reservar-servico",
    "btn-videochamada",
    "convidar-participante",
    "acao-lembrar",
    "acao-arquivar",
    "desmarcar-pessoal",
  ],
};

const SCENARIOS = [QUEUE, MY_TRAVADA, WITH_OWNER_AUTO_OF_PE, CLOSED, PERSONAL];

function build(scenario: Scenario, openMenu = true) {
  state.auth = scenario.auth ?? {
    user: { id: "u1", support: null, is_platform_admin: true },
    activeOrg: { orgId: "org-1", role: "manager" },
  };
  state.automaticoDaOrg = scenario.automaticoDaOrg ?? true;
  state.servidorDeVideo = scenario.servidorDeVideo === undefined ? "https://meet.exemplo.com.br" : scenario.servidorDeVideo;

  const conversation = {
    id: "conv-1",
    organization_id: "org-1",
    contact_id: "contato-1",
    status: "open",
    assigned_to_user_id: null,
    assigned_to_user_name: null,
    assignee_kind: "ai",
    bot_silenced_until: null,
    snooze_until: null,
    service_revision: 3,
    is_group: false,
    last_inbound_at: null,
    tags: [],
    contacts: { ...CONTACT, ...scenario.contato },
    channel_sessions: null,
    ...scenario.conversa,
  } as unknown as ConversationWithContact;

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={client}>
      <ConversationHeader conversation={conversation} onBuscar={() => {}} />
    </QueryClientProvider>,
  );



  if (openMenu) {
    fireEvent.pointerDown(screen.getByTestId("menu-de-acoes"), {
      button: 0,
      ctrlKey: false,
      pointerId: 1,
    });
  }
  return result;
}


async function contentMenu(): Promise<HTMLElement> {
  return await screen.findByTestId("menu-de-acoes-conteudo");
}


function separate(header: HTMLElement, menu: HTMLElement) {
  const visible: string[] = [];
  const inMenu: string[] = [];
  for (const action of ACTIONS) {
    const el = screen.queryByTestId(action.id);
    if (el === null) continue;
    if (menu.contains(el)) inMenu.push(action.id);
    else if (header.contains(el)) visible.push(action.id);
  }
  return { visiveis: visible.sort(), noMenu: inMenu.sort() };
}

describe("#3003 — the lean bar: everyday actions stay, the rest goes to the ⋯", () => {
  for (const scenario of SCENARIOS) {
    it(`${scenario.nome}: ${scenario.visiveis.length} in sight, ${scenario.noMenu.length} in the menu — and none less`, async () => {
      const { container } = build(scenario);
      const header = container.firstElementChild;
      expect(header, "o cabeçalho não renderizou").toBeTruthy();
      const menu = await contentMenu();

      const { visiveis: visible, noMenu: inMenu } = separate(header as HTMLElement, menu);



      expect(visible, `as ações à vista do cenário "${scenario.nome}" mudaram`).toEqual(
        [...scenario.visiveis].sort(),
      );
      expect(inMenu, `as ações do menu no cenário "${scenario.nome}" mudaram`).toEqual(
        [...scenario.noMenu].sort(),
      );



      const actionsView = visible.filter((id) => id !== "buscar-na-conversa");
      expect(
        actionsView.length,
        `a barra voltou a encher: ${actionsView.length} ações à vista — a issue pede 3 ou 4`,
      ).toBeLessThanOrEqual(4);


      expect(inMenu.length, "o menu ficou vazio — as ações sumiram, não mudaram de lugar").toBeGreaterThan(4);
    });
  }

  it("union of scenarios covers the entire INVENTORY — this is where the action removed from the component fails", () => {
    const vistas = new Set<string>();
    for (const scenario of SCENARIOS) {
      for (const id of [...scenario.visiveis, ...scenario.noMenu]) vistas.add(id);
    }
    expect(
      [...ACTIONS].map((a) => a.id).filter((id) => !vistas.has(id)),
      "ação do inventário que nenhum cenário oferece: ela saiu do componente, não do estado",
    ).toEqual([]);
    expect(vistas.size, "a união não pode ser maior que o inventário").toBe(ACTIONS.length);
  });

  it("the menu ⋯ is not optional: without it, all secondary actions disappear from the screen", async () => {
    build(QUEUE, false);
    const trigger = screen.getByTestId("menu-de-acoes");
    expect(trigger, "o cabeçalho não tem o menu ⋯ — as ações secundárias não têm para onde ir").toBeTruthy();

    expect(screen.getByRole("button", { name: "More actions" })).toBe(trigger);


    expect(trigger.className.split(/\s+/)).toContain("w-11");
    expect(trigger.className.split(/\s+/)).not.toContain("w-8");
  });
});

describe("#3003 — each menu item has an icon, name and a tab that says the EFFECT", () => {
  for (const scenario of SCENARIOS) {
    it(`${scenario.nome}: os ${scenario.noMenu.length} itens do ⋯`, async () => {
      build(scenario);
      const menu = await contentMenu();

      for (const id of scenario.noMenu) {
        const item = within(menu).getByTestId(id);
        const name = (item.getAttribute("aria-label") ?? item.textContent ?? "").trim();
        expect(name, `item sem nome no menu: ${item.outerHTML}`).not.toBe("");



        expect(
          item.querySelector("svg"),
          `"${name}" está no menu sem ícone — a issue pede ícone e nome`,
        ).not.toBeNull();

        const guide = (item.getAttribute("title") ?? "").trim();
        expect(guide, `"${name}" não tem guia curta no menu (#3003)`).not.toBe("");
        expect(guide, `a guia de "${name}" repete o rótulo em vez de dizer o efeito`).not.toBe(name.trim());
        expect(guide.length, `a guia de "${name}" não é de uma linha`).toBeLessThan(160);
      }
    });
  }

  it("the menu does not repeat the bar: no actions appear in both places", async () => {
    const { container } = build(QUEUE);
    const menu = await contentMenu();
    const { visiveis: visible, noMenu: inMenu } = separate(container.firstElementChild as HTMLElement, menu);
    expect(
      visible.filter((id) => inMenu.includes(id)),
      "ação duplicada: ela está na barra E no menu",
    ).toEqual([]);
  });
});

describe("#3003 — the menu respects the SAME conditions as the bar", () => {
  it("without video server in the installation, the video item does not exist (the guard remained in the component)", async () => {
    build({ ...QUEUE, servidorDeVideo: null });
    const menu = await contentMenu();
    expect(
      within(menu).queryByTestId("btn-videochamada"),
      "o menu prometeu uma videochamada que a instalação não tem",
    ).toBeNull();
  });

  it("without phone number in contact, call item does not exist", async () => {
    build({ ...QUEUE, contato: { phone_number: null } });
    const menu = await contentMenu();
    expect(within(menu).queryByTestId("acao-chamar")).toBeNull();
  });

  it("in the already archived conversation, 'Archive' leaves the menu — archiving again is not a gesture", async () => {
    build({
      ...QUEUE,
      conversa: { status: "archived" },
      visiveis: ["buscar-na-conversa", "acao-assumir", "acao-reabrir"],
      noMenu: [
        "acao-ver-contato",
        "acao-chamar",
        "acao-reservar-servico",
        "btn-videochamada",
        "convidar-participante",
        "marcar-pessoal",
      ],
    });
    const menu = await contentMenu();
    expect(within(menu).queryByTestId("acao-arquivar")).toBeNull();
    expect(within(menu).queryByTestId("marcar-pessoal")).toBeTruthy();
  });
});

describe("#3003 — the sheet opened by ⋯ does not leave the stuck menu open", () => {
  it("Book service: when closing the page, the ⋯ is closed and the page is not aria-hidden", async () => {
    const fetchDublado = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "content-type": "application/json" } }),
      );
    try {
      build(QUEUE);
      const menu = await contentMenu();
      fireEvent.click(within(menu).getByTestId("acao-reservar-servico"));
      const sheet = await screen.findByRole("dialog");
      expect(within(sheet).getAllByText("Book service").length).toBeGreaterThan(0);

      fireEvent.keyDown(sheet, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

      expect(
        screen.queryByTestId("menu-de-acoes-conteudo"),
        "o ⋯ continuou aberto depois de fechar a folha de reserva",
      ).toBeNull();
      expect(screen.getByTestId("menu-de-acoes").getAttribute("aria-expanded")).toBe("false");
    } finally {
      fetchDublado.mockRestore();
    }
  });
});
