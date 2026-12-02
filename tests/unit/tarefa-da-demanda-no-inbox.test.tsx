import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TarefasDaDemanda } from "@/components/inbox/TarefasDaDemanda";
import type { Tarefa } from "@/lib/tarefas/tipos";

const EU = "u-eu";
const REQUEST = "d-1";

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
    title: "Confirmar o orçamento",
    description: null,
    due_date: null,
    priority: "medium",
    status: "pending",
    lead_id: "l-1",
    contact_id: "c-1",
    demanda_id: REQUEST,
    assigned_to: null,
    created_by: EU,
    recurrence: null,
    created_at: "2026-10-13T12:00:00Z",
    updated_at: "2026-10-13T12:00:00Z",
    ...rest,
  };
}

beforeEach(() => {
  tasksHook.tarefas = [];
  tasksHook.chamadas = [];
  vi.clearAllMocks();
});

describe("TasksOfDemand — the inbox section", () => {
  it("⭐ 'New task' creates the task tied to the demand, the contact and the business, with whoever created it as responsible", async () => {
    render(
      <TarefasDaDemanda demandaId={REQUEST} contactId="c-1" leadId="l-1" podeEditar />,
    );

    await userEvent.click(screen.getByRole("button", { name: /New task/ }));
    await userEvent.type(screen.getByLabelText("What needs to be done"), "Confirmar o orçamento amanhã");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(tasksHook.criarTarefa).toHaveBeenCalledTimes(1);
    expect(tasksHook.criarTarefa).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Confirmar o orçamento amanhã",
        demanda_id: REQUEST,
        contact_id: "c-1",
        lead_id: "l-1",
        assigned_to: EU,
      }),
    );
  });

  it("⭐ consult the OPEN tasks of the current DEMAND, not the contact", () => {
    render(<TarefasDaDemanda demandaId={REQUEST} contactId="c-1" podeEditar />);
    expect(tasksHook.chamadas.at(-1)).toEqual([
      { demanda_id: REQUEST, aberto: true },
      { enabled: true },
    ]);
  });

  it("without demand and without contact, the section does not design anything or set up the consultation", () => {
    const { container } = render(<TarefasDaDemanda demandaId={null} contactId={null} podeEditar />);
    expect(container.firstChild).toBeNull();

    expect(tasksHook.chamadas).toHaveLength(0);
  });

  it("⭐ without current demand, but with contact, shows the contact's OPEN tasks (#4630)", () => {


    tasksHook.tarefas = [task({ demanda_id: null, title: "Mandar a proposta" })];
    render(<TarefasDaDemanda demandaId={null} contactId="c-1" podeEditar />);

    expect(tasksHook.chamadas.at(-1)).toEqual([{ contact_id: "c-1", aberto: true }, { enabled: true }]);
    expect(screen.getByRole("heading", { name: /Contact tasks/ })).toBeTruthy();
    expect(screen.getByText("Mandar a proposta")).toBeTruthy();
  });

  it("⭐ the divider is from the section: it travels with it and there is no trace left when it does not exist", () => {
    const withRequest = render(<TarefasDaDemanda demandaId={REQUEST} contactId="c-1" podeEditar />);
    expect(withRequest.container.firstElementChild?.getAttribute("data-orientation")).toBe("horizontal");
    withRequest.unmount();

    const onlyContact = render(<TarefasDaDemanda demandaId={null} contactId="c-1" podeEditar />);
    expect(onlyContact.container.firstElementChild?.getAttribute("data-orientation")).toBe("horizontal");
    onlyContact.unmount();

    const withoutNothing = render(<TarefasDaDemanda demandaId={null} contactId={null} podeEditar />);
    expect(withoutNothing.container.querySelectorAll('[data-orientation="horizontal"]')).toHaveLength(0);
  });

  it("the demand task appears in the list, with the deadline that the screen ruler shows", () => {
    tasksHook.tarefas = [task({ due_date: "2000-01-01T12:00:00Z", title: "Call back" })];
    render(<TarefasDaDemanda demandaId={REQUEST} contactId="c-1" podeEditar />);

    expect(screen.getByText("Call back")).toBeTruthy();

    const header = screen.getByRole("heading", { name: /Tasks for this request/ });
    expect(header.textContent).toContain("1 open");
    expect(header.textContent).toContain("1 overdue");
  });

  it("Those who only read (viewer) see the tasks but not the create button", () => {
    tasksHook.tarefas = [task()];
    render(<TarefasDaDemanda demandaId={REQUEST} contactId="c-1" podeEditar={false} />);

    expect(screen.getByText("Confirmar o orçamento")).toBeTruthy();
    expect(screen.queryByTestId("inbox-nova-tarefa")).toBeNull();
  });
});
