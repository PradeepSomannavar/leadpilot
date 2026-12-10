import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ConversationHeader } from "./ConversationHeader";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";

const state = vi.hoisted(() => ({
  auth: {
    user: { id: "u1", support: null } as Record<string, unknown>,
  },
  automaticoDaOrg: true as boolean | undefined,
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
vi.mock("@/hooks/inbox/useIaComDono", () => ({
  useAiWithOwner: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/contacts/usePersonalContact", () => ({
  useMarkPersonalContact: () => ({ mutate: vi.fn(), isPending: false }),
  useUnmarkPersonalContact: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({
  useAutomationEnabled: () => ({ data: state.automaticoDaOrg }),
}));
vi.mock("@/hooks/inbox/useEnderecoDaResposta", () => ({
  useReplyAddress: () => ({ data: undefined }),
}));
vi.mock("@/components/kanban/OwnerBadge", () => ({ OwnerBadge: () => null }));
vi.mock("@/components/inbox/PortfolioBanner", () => ({ PortfolioBanner: () => null }));
vi.mock("@/components/inbox/ReassignDialog", () => ({ ReassignDialog: () => null }));
vi.mock("@/components/inbox/WindowBadge", () => ({ WindowBadge: () => null }));
vi.mock("@/components/inbox/ChannelLogo", () => ({ ChannelLogo: () => null }));
vi.mock("@/components/voice/DialButton", () => ({ DialButton: () => null }));
vi.mock("@/components/inbox/VideoCallButton", () => ({ VideoCallButton: () => null }));
vi.mock("@/components/inbox/ConversationParticipants", () => ({
  ConversationParticipants: () => null,
  InvitationDialog: () => null,
}));
vi.mock("@/components/inbox/SnoozeButton", () => ({
  SnoozeButton: () => <button type="button">Remind</button>,
}));

const INVENTORY = [
  "Search this conversation",
  "Take over",
  "Release",
  "Return to automatic",
  "Pause automatic",
  "Transfer",
  "Remind",
  "Close",
  "Reopen",
  "Archive",
  "Mark as personal",
  "Unmark personal",
  "View contact",
  "Export conversation",
] as const;

const GUIDES_OF_OTHERS_COMPONENTS = ["Remind"];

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
  auth?: typeof state.auth;
  automaticoDaOrg?: boolean | undefined;
  esperadas: string[];
  comBusca?: boolean;
}

const SCENARIO_MORE_COMPLETE: Scenario = {
  nome: "minha, com o automático calado — o estado que devolve as duas voltas",
  conversa: {
    assigned_to_user_id: "u1",
    assignee_kind: "user",
    bot_silenced_until: new Date(Date.now() + 10 * 60_000).toISOString(),
  },
  esperadas: [
    "Release",
    "Return to automatic",
    "Transfer",
    "Remind",
    "Close",
    "Archive",
    "Mark as personal",
    "View contact",
    "Export conversation",
  ],
};

const SCENARIOS: Scenario[] = [
  {
    nome: "aberta e sem dono — a fila",
    comBusca: true,
    esperadas: [
      "Search this conversation",
      "Take over",
      "Transfer",
      "Remind",
      "Close",
      "Archive",
      "Mark as personal",
      "View contact",
      "Export conversation",
    ],
  },
  SCENARIO_MORE_COMPLETE,
  {
    nome: "com dono e o automático de pé — pausar é gesto PRÓPRIO aqui",
    conversa: { assigned_to_user_id: "u2", assignee_kind: "user" },
    esperadas: [
      "Take over",
      "Pause automatic",
      "Transfer",
      "Remind",
      "Close",
      "Archive",
      "Mark as personal",
      "View contact",
      "Export conversation",
    ],
  },
  {
    nome: "encerrada — o par Fechar/Reabrir vira Reabrir",
    conversa: { status: "closed" },
    esperadas: ["Take over", "Reopen", "Archive", "Mark as personal", "View contact", "Export conversation"],
  },
  {
    nome: "arquivada — arquivar de novo não é gesto que exista",
    conversa: { status: "archived" },
    esperadas: ["Take over", "Reopen", "Mark as personal", "View contact", "Export conversation"],
  },
  {
    nome: "contato marcado como pessoal — o par inverte",
    contato: { is_personal: true },
    auth: { user: { id: "u1", support: null, is_platform_admin: true } },
    esperadas: [
      "Take over",
      "Transfer",
      "Remind",
      "Close",
      "Archive",
      "Unmark personal",
      "View contact",
      "Export conversation",
    ],
  },
];

function mount(scenario: Scenario) {
  state.auth = scenario.auth ?? {
    user: { id: "u1", support: null, is_platform_admin: true },
  };
  state.automaticoDaOrg = scenario.automaticoDaOrg ?? true;

  const conversationLocal = {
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
    tags: [],
    contacts: { ...CONTACT, ...scenario.contato },
    channel_sessions: null,
    ...scenario.conversa,
  } as unknown as ConversationWithContact;

  return render(
    <ConversationHeader conversation={conversationLocal} onBuscar={scenario.comBusca ? () => {} : undefined} />,
  );
}

function barOfActions(): HTMLElement {
  const bar = screen.getByTestId("menu-de-acoes").parentElement;
  expect(bar, "a barra de ações não renderizou").toBeTruthy();
  return bar as HTMLElement;
}

async function openOMenu(): Promise<HTMLElement> {
  fireEvent.pointerDown(screen.getByTestId("menu-de-acoes"), {
    button: 0,
    ctrlKey: false,
    pointerId: 1,
  });
  const content = await screen.findByTestId("menu-de-acoes-conteudo");
  expect(content, "o menu ⋯ não abriu").toBeTruthy();
  return content;
}

function inArea(label: string): boolean {
  if (screen.queryAllByText(label).length > 0) return true;
  return Array.from(document.querySelectorAll<HTMLElement>("[aria-label]")).some(
    (el) => el.getAttribute("aria-label")?.trim() === label,
  );
}

describe("#3003 — parity: no toolbar action disappears", () => {
  for (const scenarioLocal of SCENARIOS) {
    it(`${scenarioLocal.nome}: continua oferecendo exatamente ${scenarioLocal.esperadas.length} ações`, async () => {
      mount(scenarioLocal);
      await openOMenu();

      const presentItems = INVENTORY.filter((labelLocal) => inArea(labelLocal));
      expect(
        [...presentItems].sort(),
        `o conjunto de ações do cenário "${scenarioLocal.nome}" mudou — ação a menos (ou a mais) quebra a paridade do #3003`,
      ).toEqual([...scenarioLocal.esperadas].sort());
    });
  }

  it("The union of scenarios covers EVERY inventory action — removing a component action fails here", async () => {
    const seenItems = new Set<string>();
    for (const scenarioLocal2 of SCENARIOS) {
      const { unmount } = mount(scenarioLocal2);
      await openOMenu();
      for (const labelLocal2 of INVENTORY) if (inArea(labelLocal2)) seenItems.add(labelLocal2);
      unmount();
    }

    expect(
      [...INVENTORY].filter((labelLocal3) => !seenItems.has(labelLocal3)),
      "ação do inventário que NENHUM cenário oferece: ela saiu do componente, não do estado",
    ).toEqual([]);
    expect(seenItems.size, "a união não pode ser maior que o inventário").toBe(INVENTORY.length);
  });
});

describe("#3003 — short guide: every toolbar button explains its action", () => {
  for (const scenarioLocal3 of SCENARIOS) {
    it(`${scenarioLocal3.nome}: nome acessível e guia, em cada botão`, async () => {
      mount(scenarioLocal3);
      const barLocal = barOfActions();
      const menu = await openOMenu();
      const targets = [
        ...Array.from(barLocal.querySelectorAll<HTMLElement>("button, a[href]")),
        ...Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"], a[href]')),
      ];
      expect(targets.length, "a barra não renderizou botão nenhum").toBeGreaterThan(0);

      for (const el of targets) {
        const nameLocal = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
        expect(nameLocal, `botão sem nome acessível na barra: ${el.outerHTML}`).not.toBe("");

        if (GUIDES_OF_OTHERS_COMPONENTS.includes(nameLocal)) continue;

        expect(
          (el.getAttribute("title") ?? "").trim(),
          `"${nameLocal}" não tem guia curta (#3003): quem está começando não sabe o que ele faz`,
        ).not.toBe("");
      }
    });
  }

  it("The guide renamed no button — accessible names remain visible labels", () => {
    mount(SCENARIO_MORE_COMPLETE);
    const barLocal2 = barOfActions();
    for (const labelLocal4 of ["Release", "Return to automatic", "Transfer", "Close"]) {
      const buttonLocal = within(barLocal2).getByRole("button", { name: labelLocal4 });
      expect(buttonLocal.textContent?.trim()).toBe(labelLocal4);
    }
  });
});

describe("#3003 — the release guide does not promise automatic mode when it will not return", () => {
  const RETURN = "Releases this conversation: it's left without an owner and automatic support replies again.";
  const QUEUE = "Releases this conversation: it's left without an owner and goes back to the queue, waiting for an agent.";
  const mine = { assigned_to_user_id: "u1", assignee_kind: "user", bot_silenced_until: "infinity" };

  const cases: Array<{ nome: string; cenario: Partial<Scenario>; guia: string }> = [
    { nome: "assumida sem escalação, org com automático", cenario: { conversa: mine }, guia: RETURN },
    {
      nome: "assumida DEPOIS de uma escalação — a RPC mantém o silêncio",
      cenario: { conversa: { ...mine, last_handoff_at: "2026-10-01T10:00:00Z" } },
      guia: QUEUE,
    },
    { nome: "org sem automático no ar", cenario: { conversa: mine, automaticoDaOrg: false }, guia: QUEUE },
    {
      nome: "contato travado (force_human) — Liberar não destrava",
      cenario: { conversa: mine, contato: { force_human: true } },
      guia: QUEUE,
    },
  ];

  for (const caseLocal of cases) {
    it(caseLocal.nome, () => {
      mount({ nome: caseLocal.nome, esperadas: [], ...caseLocal.cenario });
      expect(screen.getByRole("button", { name: "Release" }).getAttribute("title")).toBe(caseLocal.guia);
    });
  }
});
