import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ConversationHeader } from "@/components/inbox/ConversationHeader";

vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useCloseConversation", () => ({
  useCloseConversation: () => ({ mutate: vi.fn(), isPending: false }),
  useReopenConversation: () => ({ mutate: vi.fn(), isPending: false }),
  useArchiveConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useReleaseConversation", () => ({
  useReleaseConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useResumeAiAttendance", () => ({
  useResumeAiAttendance: () => ({ mutate: vi.fn(), isPending: false }),
}));
// O header monta o discador (`DialButton`), que exige o `VoiceCallProvider` do
// shell autenticado. Aqui só a largura importa: o discador fica fora da conta.
vi.mock("@/components/voice/DialButton", () => ({ DialButton: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,
  useAuth: () => ({ user: { id: "u-1" }, activeOrg: { orgId: "org-1", role: "manager" } }),
}));

const conversation = {
  id: "cv-1",
  organization_id: "org-1",
  contact_id: "ct-1",
  status: "open",
  assigned_to_user_id: null,
  assignee_kind: "ai",
  snooze_until: null,
  tags: [],
  contacts: { id: "ct-1", display_name: "Fulana", name: null, phone_number: "5511999" },
} as unknown as React.ComponentProps<typeof ConversationHeader>["conversation"];

function renderHeader(conv = conversation) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConversationHeader conversation={conv} />
    </QueryClientProvider>,
  );
}

function barraDeAcoes() {
  const barra = screen.getByTestId("menu-de-acoes").parentElement;
  expect(barra, "a barra de ações não renderizou").toBeTruthy();
  return barra as HTMLElement;
}

/** Abre o ⋯ (Radix abre no `pointerdown`) e devolve o conteúdo portalizado. */
function abrirOMenu(): HTMLElement {
  fireEvent.pointerDown(screen.getByTestId("menu-de-acoes"), {
    button: 0,
    ctrlKey: false,
    pointerId: 1,
  });
  const conteudo = screen.getByTestId("menu-de-acoes-conteudo");
  expect(conteudo, "o menu ⋯ não abriu").toBeTruthy();
  return conteudo;
}

describe("header do inbox — não trava a largura da tela", () => {
  it("a barra de ações NÃO é shrink-0 — era isso que impunha o piso de 707px", () => {
    const { container } = renderHeader();
    const header = container.firstElementChild as HTMLElement;
    // Guarda de vacuidade: sem header renderizado, todas as asserções abaixo
    // passariam por não haver o que verificar.
    expect(header, "o header não renderizou").toBeTruthy();

    const coluna = header.children[1] as HTMLElement;
    expect(coluna, "a coluna de ações não renderizou").toBeTruthy();
    for (const el of [coluna, barraDeAcoes()]) {
      expect(
        el.className.split(/\s+/),
        "`shrink-0` de volta na barra de ações: o header volta a travar em 707px e o painel de CRM sai da tela em 1280px",
      ).not.toContain("shrink-0");
      expect(el.className).toContain("min-w-0");
    }
  });

  it("o header pode reorganizar em vez de esconder ação", () => {
    const { container } = renderHeader();
    const header = container.firstElementChild as HTMLElement;
    const acoes = barraDeAcoes();
    expect(header.className).toContain("flex-wrap");
    expect(acoes.className).toContain("flex-wrap");
    expect(acoes.className).toContain("min-w-0");
  });

  it("as ações continuam TODAS no header — reorganizar não é esconder", () => {
    renderHeader();
    // Se um dia alguém "resolver" o aperto colapsando ações num menu, este caso
    // reprova. Esconder ação de quem atende é pior que uma segunda linha.
    for (const rotulo of ["Take over", "Transfer", "Close"]) {
      expect(screen.getByText(rotulo), `a ação "${rotulo}" sumiu do header`).toBeTruthy();
    }
  });

  it("com o selo do automático, nenhuma ação some e o selo não divide linha com nome nem ações (#1625)", () => {
    renderHeader({
      ...conversation,
      assigned_to_user_id: "u-1",
      assigned_to_user_name: "Me",
      assignee_kind: "user",
      bot_silenced_until: new Date(Date.now() + 10 * 60_000).toISOString(),
    } as typeof conversation);

    const selo = screen.getByTestId("badge-atendimento-humano");
    expect(selo.textContent).toBe("Automatic resumes shortly");

    const barra = barraDeAcoes();
    expect(barra.contains(selo), "o selo voltou para a linha das ações").toBe(false);
    const linhaDoNome = screen.getByRole("heading", { name: "Fulana" }).parentElement as HTMLElement;
    expect(linhaDoNome.contains(selo), "o selo voltou para a linha do nome").toBe(false);

    const menu = abrirOMenu();
    for (const rotulo of ["Release", "Return to automatic", "Transfer", "Remind", "Close", "Archive"]) {
      expect(
        screen.queryAllByText(rotulo).length,
        `a ação "${rotulo}" sumiu do cabeçalho — nem na barra, nem no menu`,
      ).toBeGreaterThan(0);
    }
    // As do dia a dia seguem à vista...
    for (const rotulo of ["Release", "Return to automatic", "Transfer", "Close"]) {
      expect(
        within(barra).queryAllByText(rotulo).length,
        `a ação "${rotulo}" saiu da barra sem ser do dia a dia`,
      ).toBeGreaterThan(0);
    }
    // ...e as secundárias estão no menu, com nome.
    for (const rotulo of ["Remind", "Archive"]) {
      expect(
        within(menu).queryAllByText(rotulo).length,
        `"${rotulo}" saiu da barra e não está no menu: ação de quem atende escondida`,
      ).toBeGreaterThan(0);
    }
  });

  it("no celular a barra é UMA fileira que rola, não três ou quatro que comem a conversa", () => {
    renderHeader();
    const classes = barraDeAcoes().className.split(/\s+/);
    for (const c of ["max-md:flex-nowrap", "max-md:overflow-x-auto", "max-md:[&>*]:shrink-0"]) {
      expect(classes, `sem \`${c}\` a barra volta a empilhar fileiras no celular`).toContain(c);
    }
  });

  it("no celular Assumir vem primeiro, a fileira mostra que rola e some com o teclado (F2)", () => {
    // Só CSS: a ordem do DOM (a do computador e a do teclado) não muda.
    renderHeader();
    const assumir = screen.getByRole("button", { name: "Take over" });
    expect(assumir.className.split(/\s+/)).toContain("max-md:order-first");

    const barra = barraDeAcoes();
    expect(barra.className, "sem a máscara nada indica que há botões à direita").toMatch(
      /max-md:\[mask-image:linear-gradient\(/,
    );
    // Com o teclado aberto a coluna das ações sai, e o fio fica com a altura.
    // `max-md:` é obrigatório: no computador encolher a janela não é teclado.
    const coluna = barra.parentElement as HTMLElement;
    expect(coluna.className.split(/\s+/)).toContain("max-md:group-data-[teclado-aberto]/conversa:hidden");
    expect(coluna.className).not.toMatch(/(?:^|\s)group-data-\[teclado-aberto\]/);
  });

  it("no celular o telefone sai do cabeçalho (continua na Ficha)", () => {
    renderHeader();
    const telefone = screen.getByText(/5511999|\+55/).closest("p") as HTMLElement;
    expect(telefone.className.split(/\s+/)).toContain("max-md:hidden");
  });

  it('"Ver contato" existe no DOM — agora no menu ⋯, em qualquer largura', () => {
    renderHeader();
    const menu = abrirOMenu();
    const link = within(menu).getByText("View contact").closest("a") as HTMLElement;
    expect(link, "o link para o contato sumiu do markup").toBeTruthy();
    expect(link.getAttribute("href")).toBe("/app/contacts/ct-1");
    expect(link.getAttribute("title")?.trim(), "a porta para o contato está sem guia").toBeTruthy();
  });
});
