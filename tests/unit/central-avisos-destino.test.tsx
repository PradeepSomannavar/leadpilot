import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AgentInboxList } from "@/app/app/ai/inbox/_components/AgentInboxList";
import { useAgentInbox, useResolveAllInboxItems, useUpdateInboxItem, type AgentInboxItem } from "@/hooks/ai/useAgentInbox";
import { ApiError } from "@/lib/api/types";
vi.mock("@/hooks/ai/useAgentInbox", () => ({ useAgentInbox: vi.fn(), useUpdateInboxItem: vi.fn(), useResolveAllInboxItems: vi.fn(), useDispararAcoesParadas: () => ({ mutate: vi.fn(), isPending: false, isError: false }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLocaleDeData: () => undefined }));
const mutate = vi.fn();
const item: AgentInboxItem = { id: "aviso", kind: "handoff", severity: "warn", title: "Atendimento aguardando", body: null, ref_kind: "conversation", ref_id: "ref", status: "open", created_at: new Date().toISOString(), destination: { estado: "disponivel", href: "/app/inbox/ref", rotulo: "Open conversation" } };
function dados(value = item) {
  vi.mocked(useAgentInbox).mockReturnValue({ data: { items: [value], open_count: 1 }, isLoading: false, podeConsultar: true } as ReturnType<typeof useAgentInbox>);
}
beforeEach(() => { vi.clearAllMocks(); dados(); vi.mocked(useUpdateInboxItem).mockReturnValue({ mutate, isPending: false } as unknown as ReturnType<typeof useUpdateInboxItem>); vi.mocked(useResolveAllInboxItems).mockReturnValue({ mutate: vi.fn(), isPending: false } as unknown as ReturnType<typeof useResolveAllInboxItems>); });
describe("Central: navegação separada da resolução", () => {
  it("contexto é link, clique não muda status; resolver chama uma vez", () => {
    render(<AgentInboxList canResolve />);
    const link = screen.getByRole("link", { name: "Open conversation" });
    expect(link).toHaveAttribute("href", "/app/inbox/ref");
    fireEvent.click(link); expect(mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Mark resolved" }));
    expect(mutate).toHaveBeenCalledExactlyOnceWith({ id: "aviso", status: "resolved" });
    // Sem resposta de sucesso, o item continua aberto: não há remoção otimista.
    expect(screen.getByText(item.title)).toBeVisible();
  });
  it("o link do destino tem 44px de altura no celular", () => {
    render(<AgentInboxList canResolve />);
    // O size `sm` dá `h-11`, mas o `h-auto` do link o derruba; o piso volta só abaixo de md.
    expect(screen.getByRole("link", { name: "Open conversation" }).className.split(/\s+/)).toContain("max-md:min-h-11");
  });
  it("resolvido mantém contexto e reabertura independente", () => {
    dados({ ...item, status: "resolved" }); render(<AgentInboxList canResolve />);
    expect(screen.getByRole("link")).toBeVisible(); fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    expect(mutate).toHaveBeenCalledExactlyOnceWith({ id: "aviso", status: "open" });
  });
  it("fallback mostra orientação sem botão defeituoso", () => {
    dados({ ...item, destination: { estado: "indisponivel", orientacao: "Contexto indisponível" } }); render(<AgentInboxList canResolve />);
    expect(screen.queryByRole("link")).toBeNull(); expect(screen.getByText("Contexto indisponível")).toBeVisible();
    expect(screen.getByRole("button", { name: "Mark resolved" })).toBeEnabled();
  });
  it("falha inicial oferece nova tentativa e nunca afirma lista vazia", () => {
    const refetch = vi.fn();
    vi.mocked(useAgentInbox).mockReturnValue({ data: undefined, isError: true, isLoading: false, refetch, podeConsultar: true } as unknown as ReturnType<typeof useAgentInbox>);
    render(<AgentInboxList canResolve />);
    expect(screen.getByRole("alert")).toHaveTextContent("We couldn't load the notifications.");
    expect(screen.queryByText("No open notifications")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });
  it("falha de refetch conserva itens carregados com aviso de desatualização", () => {
    vi.mocked(useAgentInbox).mockReturnValue({ data: { items: [item], open_count: 1 }, isError: true, isLoading: false, refetch: vi.fn(), podeConsultar: true } as unknown as ReturnType<typeof useAgentInbox>);
    render(<AgentInboxList canResolve />);
    expect(screen.getByText(item.title)).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("The list below may be outdated.");
    expect(screen.getByRole("link", { name: "Open conversation" })).toBeVisible();
  });
  it("erro ao resolver fica visível e preserva o aviso aberto", () => {
    vi.mocked(useUpdateInboxItem).mockReturnValue({ mutate, isPending: false, isError: true } as unknown as ReturnType<typeof useUpdateInboxItem>);
    render(<AgentInboxList canResolve />);
    expect(screen.getByRole("alert")).toHaveTextContent("We couldn't update this notification.");
    expect(screen.getByText(item.title)).toBeVisible();
    expect(screen.getByRole("button", { name: "Mark resolved" })).toBeEnabled();
  });
  it.each([401, 403])("refetch %i retira dados e ações autorizadas anteriormente", status => {
    vi.mocked(useAgentInbox).mockReturnValue({ data: { items: [item], open_count: 1 }, isError: true, error: new ApiError(status, "forbidden", undefined, "req"), isLoading: false, refetch: vi.fn(), podeConsultar: true } as unknown as ReturnType<typeof useAgentInbox>);
    render(<AgentInboxList canResolve />);
    expect(screen.getByRole("alert")).toHaveTextContent("Your access to notifications isn't available.");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(item.title)).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark resolved" })).toBeNull();
  });
  it("nova leitura bem-sucedida recupera lista e remove estado de falha", () => {
    vi.mocked(useAgentInbox).mockReturnValue({ data: undefined, isError: true, isLoading: false, refetch: vi.fn(), podeConsultar: true } as unknown as ReturnType<typeof useAgentInbox>);
    const view = render(<AgentInboxList canResolve />);
    expect(screen.getByRole("alert")).toBeVisible();
    dados(); view.rerender(<AgentInboxList canResolve />);
    expect(screen.queryByRole("alert")).toBeNull(); expect(screen.getByRole("link")).toBeVisible();
  });
});