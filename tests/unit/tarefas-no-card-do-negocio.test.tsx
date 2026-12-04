import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TarefasDoNegocio } from "@/components/kanban/TarefasDoNegocio";
import { TarefasNoCard } from "@/components/kanban/TarefasNoCard";
import type { Tarefa } from "@/lib/tarefas/tipos";

const EU = "u-eu";

const tasksHook = vi.hoisted(() => ({
  tarefas: [] as Tarefa[],
  criarTarefa: vi.fn(async () => ({})),
  editarTarefa: vi.fn(async () => ({})),
  apagarTarefa: vi.fn(async () => ({})),
  alternarConcluida: vi.fn(async () => ({})),
  chamadas: [] as unknown[][],
}));

vi.mock("@/hooks/tasks/useTasks", () => ({
  useTasks: (...args: unknown[]) => {
    tasksHook.chamadas.push(args);
    return {
      tarefas: tasksHook.tarefas,
      carregando: false,
      falhou: false,
      recarregar: vi.fn(),
      criarTarefa: tasksHook.criarTarefa,
      editarTarefa: tasksHook.editarTarefa,
      apagarTarefa: tasksHook.apagarTarefa,
      alternarConcluida: tasksHook.alternarConcluida,
    };
  },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useUser: () => ({ id: EU }) }));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({
    isSuccess: true,
    data: [
      { user_id: EU, role: "agent", full_name: "Eu Mesmo" },
      { user_id: "u-ana", role: "agent", full_name: "Ana" },
    ],
  }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

function task(rest: Partial<Tarefa> = {}): Tarefa {
  return {
    id: "t-1",
    organization_id: "org-1",
    title: "Ligar para confirmar a entrega",
    description: null,
    due_date: null,
    priority: "medium",
    status: "pending",
    lead_id: "l-1",
    contact_id: "c-1",
    demanda_id: null,
    assigned_to: null,
    created_by: EU,
    recurrence: null,
    created_at: "2026-10-01T12:00:00Z",
    updated_at: "2026-10-01T12:00:00Z",
    ...rest,
  };
}

beforeEach(() => {
  tasksHook.tarefas = [];
  tasksHook.chamadas = [];
  vi.clearAllMocks();
});

describe("TasksDoNegocio — the Tasks section of the dossier", () => {
  it("⭐ 'New task' creates the task tied to the business and contact, with whoever created it as responsible", async () => {
    render(<TarefasDoNegocio leadId="l-1" contactId="c-1" podeEditar aberto />);

    await userEvent.click(screen.getByRole("button", { name: "New task" }));
    await userEvent.type(screen.getByLabelText("What needs to be done"), "Enviar a proposta revisada");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(tasksHook.criarTarefa).toHaveBeenCalledTimes(1);
    expect(tasksHook.criarTarefa).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Enviar a proposta revisada",
        lead_id: "l-1",
        contact_id: "c-1",
        assigned_to: EU,
      }),
    );
  });

  it("consult only the tasks of THIS business, and only with the dossier open", () => {
    const { rerender } = render(
      <TarefasDoNegocio leadId="l-1" contactId={null} podeEditar aberto={false} />,
    );
    expect(tasksHook.chamadas.at(-1)).toEqual([{ lead_id: "l-1" }, { enabled: false }]);

    rerender(<TarefasDoNegocio leadId="l-1" contactId={null} podeEditar aberto />);
    expect(tasksHook.chamadas.at(-1)).toEqual([{ lead_id: "l-1" }, { enabled: true }]);
  });

  it("the header counts the open and late ones with the list ruler", () => {
    tasksHook.tarefas = [
      task({ id: "t-1", due_date: "2000-01-01T12:00:00Z" }),
      task({ id: "t-2", status: "in_progress" }),
      task({ id: "t-3", status: "done", due_date: "2000-01-01T12:00:00Z" }),
    ];
    render(<TarefasDoNegocio leadId="l-1" contactId="c-1" podeEditar aberto />);

    const header = screen.getByRole("heading", { name: /Tasks/ });
    expect(header.textContent).toContain("2 open");
    expect(header.textContent).toContain("1 overdue");
  });

  it("Those who only read (viewer) see the tasks but not the create button", () => {
    tasksHook.tarefas = [task()];
    render(<TarefasDoNegocio leadId="l-1" contactId="c-1" podeEditar={false} aberto />);

    expect(screen.getByText("Ligar para confirmar a entrega")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New task" })).toBeNull();
  });

  it("editing the title DOES NOT resend a person responsible that no one has touched (he may have left the team)", async () => {
    tasksHook.tarefas = [task({ assigned_to: "u-que-saiu" })];
    render(<TarefasDoNegocio leadId="l-1" contactId="c-1" podeEditar aberto />);

    await userEvent.click(screen.getByRole("button", { name: "Edit the task" }));
    const titulo = screen.getByLabelText("What needs to be done");
    await userEvent.clear(titulo);
    await userEvent.type(titulo, "Ligar amanhã");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(tasksHook.editarTarefa).toHaveBeenCalledTimes(1);
    const [, entry] = tasksHook.editarTarefa.mock.calls[0] as unknown as [string, object];
    expect(entry).toMatchObject({ title: "Ligar amanhã" });
    expect(entry).not.toHaveProperty("assigned_to");
  });
});

describe("TasksNoCard — the card stamp on the board", () => {
  it("no open task, doesn't draw anything", () => {
    const { container } = render(<TarefasNoCard />);
    expect(container.firstChild).toBeNull();
  });

  it("⭐ tells you how many are open and how many have expired, in words for the screen reader", () => {
    render(<TarefasNoCard tarefas={{ abertas: 3, atrasadas: 1 }} />);
    expect(screen.getByRole("img", { name: "3 open tasks · 1 overdue" })).toBeTruthy();
  });

  it("no delay, no mention of delay", () => {
    render(<TarefasNoCard tarefas={{ abertas: 1, atrasadas: 0 }} />);
    expect(screen.getByRole("img", { name: "1 open task" })).toBeTruthy();
  });
});
