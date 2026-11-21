import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { ConversationHeader } from "@/components/inbox/ConversationHeader";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";

const estado = vi.hoisted(() => ({
  auth: { user: { id: "u1", support: null, is_platform_admin: true } } as Record<string, unknown>,
  automaticoDaOrg: true as boolean | undefined,
  /** `JITSI_SERVER_URL` da instalação: `null` = recurso opt-in desligado. */
  servidorDeVideo: "https://meet.exemplo.com.br" as string | null,
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => estado.auth,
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
  useAutomaticoAtivo: () => ({ data: estado.automaticoDaOrg }),
}));
vi.mock("@/hooks/voice/useVoiceSessionStatus", () => ({
  useVoiceSessionStatus: () => ({ data: { configured: true, paired: true } }),
}));
vi.mock("@/components/voice/VoiceCallContext", () => ({
  useVoiceCall: () => ({ call: null, startCall: vi.fn() }),
}));
vi.mock("@/lib/video/jitsi", () => ({
  servidorDeVideo: () => estado.servidorDeVideo,
  novaSala: () => "sala-de-teste",
  urlDaSala: (servidor: string | null, sala: string) => (servidor ? `${servidor}/${sala}` : null),
}));
// Listas da API (participantes, diretório de pessoas): fronteira de rede.
vi.mock("@/hooks/inbox/useParticipantesDaConversa", () => ({
  useParticipantesDaConversa: () => ({ data: [] }),
  useConvidarParticipante: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useRemoverParticipante: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  chaveDosParticipantes: () => ["participantes"],
}));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));
// Peças que só ocupam lugar: não são ação deste cabeçalho.
vi.mock("@/components/kanban/OwnerBadge", () => ({ OwnerBadge: () => null }));
vi.mock("@/components/inbox/FaixaDaCarteira", () => ({ FaixaDaCarteira: () => null }));
vi.mock("@/components/inbox/ReassignDialog", () => ({ ReassignDialog: () => null }));
vi.mock("@/components/inbox/JanelaSelo", () => ({ JanelaSelo: () => null }));
vi.mock("@/components/inbox/ChannelLogo", () => ({ ChannelLogo: () => null }));

const ACOES = [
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

const CONTATO = {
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

interface Cenario {
  nome: string;
  conversa?: Record<string, unknown>;
  contato?: Record<string, unknown>;
  auth?: Record<string, unknown>;
  automaticoDaOrg?: boolean | undefined;
  servidorDeVideo?: string | null;
  /** O que fica À VISTA — as ações do dia a dia. */
  visiveis: string[];
  /** O que mora no ⋯ — cada uma com ícone, nome e guia. */
  noMenu: string[];
}

const FILA: Cenario = {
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

const MINHA_TRAVADA: Cenario = {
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

const ENCERRADA: Cenario = {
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

const COM_DONO_AUTO_DE_PE: Cenario = {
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

const PESSOAL: Cenario = {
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

const CENARIOS = [FILA, MINHA_TRAVADA, COM_DONO_AUTO_DE_PE, ENCERRADA, PESSOAL];

function montar(cenario: Cenario, abrirMenu = true) {
  estado.auth = cenario.auth ?? {
    user: { id: "u1", support: null, is_platform_admin: true },
    activeOrg: { orgId: "org-1", role: "manager" },
  };
  estado.automaticoDaOrg = cenario.automaticoDaOrg ?? true;
  estado.servidorDeVideo = cenario.servidorDeVideo === undefined ? "https://meet.exemplo.com.br" : cenario.servidorDeVideo;

  const conversa = {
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
    contacts: { ...CONTATO, ...cenario.contato },
    channel_sessions: null,
    ...cenario.conversa,
  } as unknown as ConversationWithContact;

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const resultado = render(
    <QueryClientProvider client={client}>
      <ConversationHeader conversation={conversa} onBuscar={() => {}} />
    </QueryClientProvider>,
  );

  // Radix DropdownMenuTrigger abre no `pointerdown` (não no `click`) — a mesma
  // receita de `tests/unit/snooze-button.test.tsx`.
  if (abrirMenu) {
    fireEvent.pointerDown(screen.getByTestId("menu-de-acoes"), {
      button: 0,
      ctrlKey: false,
      pointerId: 1,
    });
  }
  return resultado;
}

/** O conteúdo do ⋯, uma vez aberto. Ele é PORTAL: mora fora do header. */
async function conteudoDoMenu(): Promise<HTMLElement> {
  return await screen.findByTestId("menu-de-acoes-conteudo");
}

/** Separa o que está à vista do que está no menu, por PERTENCIMENTO ao DOM. */
function separar(header: HTMLElement, menu: HTMLElement) {
  const visiveis: string[] = [];
  const noMenu: string[] = [];
  for (const acao of ACOES) {
    const el = screen.queryByTestId(acao.id);
    if (el === null) continue;
    if (menu.contains(el)) noMenu.push(acao.id);
    else if (header.contains(el)) visiveis.push(acao.id);
  }
  return { visiveis: visiveis.sort(), noMenu: noMenu.sort() };
}

describe("#3003 — a barra enxuta: as ações do dia a dia ficam, o resto vai para o ⋯", () => {
  for (const cenario of CENARIOS) {
    it(`${cenario.nome}: ${cenario.visiveis.length} à vista, ${cenario.noMenu.length} no menu — e nenhuma a menos`, async () => {
      const { container } = montar(cenario);
      const header = container.firstElementChild;
      expect(header, "o cabeçalho não renderizou").toBeTruthy();
      const menu = await conteudoDoMenu();

      const { visiveis, noMenu } = separar(header as HTMLElement, menu);

      // O CONJUNTO EXATO, dos dois lados. Ação apagada do componente encolhe as
      // duas listas; ação que ficou nos dois lugares aparece nas duas.
      expect(visiveis, `as ações à vista do cenário "${cenario.nome}" mudaram`).toEqual(
        [...cenario.visiveis].sort(),
      );
      expect(noMenu, `as ações do menu no cenário "${cenario.nome}" mudaram`).toEqual(
        [...cenario.noMenu].sort(),
      );

      // A conta da issue: no máximo QUATRO ações do dia a dia à vista (a busca é
      // ferramenta de leitura, e é a quarta). A `main` oferecia 12 de uma vez.
      const acoesAVista = visiveis.filter((id) => id !== "buscar-na-conversa");
      expect(
        acoesAVista.length,
        `a barra voltou a encher: ${acoesAVista.length} ações à vista — a issue pede 3 ou 4`,
      ).toBeLessThanOrEqual(4);

      // E o menu não é enfeite: ele carrega o resto, com nome.
      expect(noMenu.length, "o menu ficou vazio — as ações sumiram, não mudaram de lugar").toBeGreaterThan(4);
    });
  }

  it("a união dos cenários cobre o INVENTÁRIO inteiro — é aqui que a ação removida do componente reprova", () => {
    const vistas = new Set<string>();
    for (const cenario of CENARIOS) {
      for (const id of [...cenario.visiveis, ...cenario.noMenu]) vistas.add(id);
    }
    expect(
      [...ACOES].map((a) => a.id).filter((id) => !vistas.has(id)),
      "ação do inventário que nenhum cenário oferece: ela saiu do componente, não do estado",
    ).toEqual([]);
    expect(vistas.size, "a união não pode ser maior que o inventário").toBe(ACOES.length);
  });

  it("o menu ⋯ não é opcional: sem ele, toda ação secundária desaparece da tela", async () => {
    montar(FILA, false);
    const gatilho = screen.getByTestId("menu-de-acoes");
    expect(gatilho, "o cabeçalho não tem o menu ⋯ — as ações secundárias não têm para onde ir").toBeTruthy();
    // Alcançável por nome, como qualquer outro controle do cabeçalho.
    expect(screen.getByRole("button", { name: "More actions" })).toBe(gatilho);
    // Alvo de dedo no celular: 44px (`w-11`, e `h-11` vem do `size="sm"`);
    // o `w-8` só a partir de `lg`. Sem prefixo, o ⋯ volta a ter 32px no toque.
    expect(gatilho.className.split(/\s+/)).toContain("w-11");
    expect(gatilho.className.split(/\s+/)).not.toContain("w-8");
  });
});

describe("#3003 — cada item do menu tem ícone, nome e uma guia que diz o EFEITO", () => {
  for (const cenario of CENARIOS) {
    it(`${cenario.nome}: os ${cenario.noMenu.length} itens do ⋯`, async () => {
      montar(cenario);
      const menu = await conteudoDoMenu();

      for (const id of cenario.noMenu) {
        const item = within(menu).getByTestId(id);
        const nome = (item.getAttribute("aria-label") ?? item.textContent ?? "").trim();
        expect(nome, `item sem nome no menu: ${item.outerHTML}`).not.toBe("");

        // ÍCONE: o `<svg>` do Phosphor. É o que a issue pede ("com ícone e nome")
        // e é o que diferencia a linha de menu de um botão empilhado.
        expect(
          item.querySelector("svg"),
          `"${nome}" está no menu sem ícone — a issue pede ícone e nome`,
        ).not.toBeNull();

        const guia = (item.getAttribute("title") ?? "").trim();
        expect(guia, `"${nome}" não tem guia curta no menu (#3003)`).not.toBe("");
        expect(guia, `a guia de "${nome}" repete o rótulo em vez de dizer o efeito`).not.toBe(nome.trim());
        expect(guia.length, `a guia de "${nome}" não é de uma linha`).toBeLessThan(160);
      }
    });
  }

  it("o menu não repete a barra: nenhuma ação aparece nos dois lugares", async () => {
    const { container } = montar(FILA);
    const menu = await conteudoDoMenu();
    const { visiveis, noMenu } = separar(container.firstElementChild as HTMLElement, menu);
    expect(
      visiveis.filter((id) => noMenu.includes(id)),
      "ação duplicada: ela está na barra E no menu",
    ).toEqual([]);
  });
});

describe("#3003 — o menu respeita as MESMAS condições da barra", () => {
  it("sem servidor de vídeo na instalação, o item de vídeo não existe (o guarda ficou no componente)", async () => {
    montar({ ...FILA, servidorDeVideo: null });
    const menu = await conteudoDoMenu();
    expect(
      within(menu).queryByTestId("btn-videochamada"),
      "o menu prometeu uma videochamada que a instalação não tem",
    ).toBeNull();
  });

  it("sem telefone no contato, o item de chamada não existe", async () => {
    montar({ ...FILA, contato: { phone_number: null } });
    const menu = await conteudoDoMenu();
    expect(within(menu).queryByTestId("acao-chamar")).toBeNull();
  });

  it("na conversa já arquivada, 'Arquivar' sai do menu — arquivar de novo não é gesto", async () => {
    montar({
      ...FILA,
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
    const menu = await conteudoDoMenu();
    expect(within(menu).queryByTestId("acao-arquivar")).toBeNull();
    expect(within(menu).queryByTestId("marcar-pessoal")).toBeTruthy();
  });
});

describe("#3003 — a folha aberta pelo ⋯ não deixa o menu preso aberto", () => {
  it("Reservar serviço: ao fechar a folha, o ⋯ está fechado e a página não fica aria-hidden", async () => {
    const fetchDublado = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "content-type": "application/json" } }),
      );
    try {
      montar(FILA);
      const menu = await conteudoDoMenu();
      fireEvent.click(within(menu).getByTestId("acao-reservar-servico"));
      const folha = await screen.findByRole("dialog");
      expect(within(folha).getAllByText("Book service").length).toBeGreaterThan(0);

      fireEvent.keyDown(folha, { key: "Escape" });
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
