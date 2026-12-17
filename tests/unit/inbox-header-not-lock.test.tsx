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

function barOfActions() {
  const bar = screen.getByTestId("menu-de-acoes").parentElement;
  expect(bar, "a barra de ações não renderizou").toBeTruthy();
  return bar as HTMLElement;
}


function openMenu(): HTMLElement {
  fireEvent.pointerDown(screen.getByTestId("menu-de-acoes"), {
    button: 0,
    ctrlKey: false,
    pointerId: 1,
  });
  const content = screen.getByTestId("menu-de-acoes-conteudo");
  expect(content, "o menu ⋯ não abriu").toBeTruthy();
  return content;
}

describe("inbox header — does not block the screen width", () => {
  it("the action bar is NOT shrink-0 — that's what imposed the 707px floor", () => {
    const { container } = renderHeader();
    const header = container.firstElementChild as HTMLElement;


    expect(header, "o header não renderizou").toBeTruthy();

    const column = header.children[1] as HTMLElement;
    expect(column, "a coluna de ações não renderizou").toBeTruthy();
    for (const el of [column, barOfActions()]) {
      expect(
        el.className.split(/\s+/),
        "`shrink-0` de volta na barra de ações: o header volta a travar em 707px e o painel de CRM sai da tela em 1280px",
      ).not.toContain("shrink-0");
      expect(el.className).toContain("min-w-0");
    }
  });

  it("header can rearrange instead of hiding action", () => {
    const { container } = renderHeader();
    const header = container.firstElementChild as HTMLElement;
    const actions = barOfActions();
    expect(header.className).toContain("flex-wrap");
    expect(actions.className).toContain("flex-wrap");
    expect(actions.className).toContain("min-w-0");
  });

  it("the actions remain ALL in the header — reorganizing is not hiding", () => {
    renderHeader();


    for (const label of ["Take over", "Transfer", "Close"]) {
      expect(screen.getByText(label), `a ação "${label}" sumiu do header`).toBeTruthy();
    }
  });

  it("with the automatic seal, no action disappears and the seal does not share a line with name or actions (#1625)", () => {
    renderHeader({
      ...conversation,
      assigned_to_user_id: "u-1",
      assigned_to_user_name: "Me",
      assignee_kind: "user",
      bot_silenced_until: new Date(Date.now() + 10 * 60_000).toISOString(),
    } as typeof conversation);

    const badge = screen.getByTestId("badge-atendimento-humano");
    expect(badge.textContent).toBe("Automatic resumes shortly");

    const bar = barOfActions();
    expect(bar.contains(badge), "o selo voltou para a linha das ações").toBe(false);
    const rowName = screen.getByRole("heading", { name: "Fulana" }).parentElement as HTMLElement;
    expect(rowName.contains(badge), "o selo voltou para a linha do nome").toBe(false);

    const menu = openMenu();
    for (const label of ["Release", "Return to automatic", "Transfer", "Remind", "Close", "Archive"]) {
      expect(
        screen.queryAllByText(label).length,
        `a ação "${label}" sumiu do cabeçalho — nem na barra, nem no menu`,
      ).toBeGreaterThan(0);
    }

    for (const label of ["Release", "Return to automatic", "Transfer", "Close"]) {
      expect(
        within(bar).queryAllByText(label).length,
        `a ação "${label}" saiu da barra sem ser do dia a dia`,
      ).toBeGreaterThan(0);
    }

    for (const label of ["Remind", "Archive"]) {
      expect(
        within(menu).queryAllByText(label).length,
        `"${label}" saiu da barra e não está no menu: ação de quem atende escondida`,
      ).toBeGreaterThan(0);
    }
  });

  it("on cell phones the bar is ONE row that scrolls, not three or four that eat up the conversation", () => {
    renderHeader();
    const classes = barOfActions().className.split(/\s+/);
    for (const c of ["max-md:flex-nowrap", "max-md:overflow-x-auto", "max-md:[&>*]:shrink-0"]) {
      expect(classes, `sem \`${c}\` a barra volta a empilhar fileiras no celular`).toContain(c);
    }
  });

  it("on cell phones Assume comes first, the row shows that it scrolls and disappears with the keyboard (F2)", () => {

    renderHeader();
    const assume = screen.getByRole("button", { name: "Take over" });
    expect(assume.className.split(/\s+/)).toContain("max-md:order-first");

    const bar = barOfActions();
    expect(bar.className, "sem a máscara nada indica que há botões à direita").toMatch(
      /max-md:\[mask-image:linear-gradient\(/,
    );


    const column = bar.parentElement as HTMLElement;
    expect(column.className.split(/\s+/)).toContain("max-md:group-data-[teclado-aberto]/conversa:hidden");
    expect(column.className).not.toMatch(/(?:^|\s)group-data-\[teclado-aberto\]/);
  });

  it("on cell phones the phone leaves the header (continues in the Sheet)", () => {
    renderHeader();
    const phone = screen.getByText(/5511999|\+55/).closest("p") as HTMLElement;
    expect(phone.className.split(/\s+/)).toContain("max-md:hidden");
  });

  it('"View contact" exists in the DOM — now in the menu ⋯, in any width', () => {
    renderHeader();
    const menu = openMenu();
    const link = within(menu).getByText("View contact").closest("a") as HTMLElement;
    expect(link, "o link para o contato sumiu do markup").toBeTruthy();
    expect(link.getAttribute("href")).toBe("/app/contacts/ct-1");
    expect(link.getAttribute("title")?.trim(), "a porta para o contato está sem guia").toBeTruthy();
  });
});
