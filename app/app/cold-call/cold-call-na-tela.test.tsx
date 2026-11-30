import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";

import { ColdCall, SeletorDoResultado } from "./_client";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ orgId: "org-1", name: "Clínica", role: "admin" }),
  useUser: () => ({ id: "u", email: "u@x.com" }),
}));
vi.mock("@/hooks/team/useTeamMembers", () => ({ useTeamMembers: () => ({ data: { data: [] } }) }));
vi.mock("./_guia", () => ({ GuiaDoColdCall: () => null, guiaJaVisto: () => true }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));
// The call session reads the voice channel; here it is unpaired, so calls use the dialer.
vi.mock("@/hooks/voice/useVoiceSessionStatus", () => ({ useVoiceSessionStatus: () => ({ data: undefined, refetch: vi.fn() }) }));
vi.mock("@/components/voice/VoiceCallContext", () => ({
  useVoiceCall: () => ({ call: null, startCall: vi.fn(), hangUp: vi.fn(), ultimoFim: null }),
}));
// The real ImportarLeads uploads a file; here it is only the button that reports "importei".
vi.mock("@/app/app/kanban/_components/ImportarLeads", () => ({
  ImportarLeads: ({ onImportado }: { onImportado?: () => void }) => (
    <button type="button" onClick={() => onImportado?.()}>
      importar-falso
    </button>
  ),
}));

const FUNIL = { id: "funil", name: "Cold Call", slug: "cold-call", description: null, position: 1, is_default: false };

function lead(i: number) {
  return {
    id: `lead-${i}`,
    titulo: `Lead ${i}`,
    descricao: null,
    tags: [],
    contato_id: `contato-${i}`,
    tem_foto: false,
    nao_ligar: null,
    contato_nome: `Pessoa ${i}`,
    telefone: `+5511900000${i}`,
    email: null,
    endereco: null,
    conversa_id: null,
    responsavel_id: null,
    etapa: "na-fila",
    etapa_nome: "In queue",
    tentativas: 0,
    ultima_tentativa_em: null,
    ultimo_resultado: null,
    historico: [],
    criado_em: "2026-11-01T00:00:00Z",
  };
}

function comQuery(ui: ReactNode) {
// The production settings that hide the defect: no refetch on focus and staleTime of 30 s.
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false } } });
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("importing on the Cold Call screen updates the queue", () => {
  it("after importing, the queue is read again and shows the new entries", async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ data: { funil: FUNIL, roteiro: "", leads: [] } })
      .mockResolvedValue({ data: { funil: FUNIL, roteiro: "", leads: [lead(1)] } });
    render(comQuery(<ColdCall />));
    await screen.findByText("importar-falso");
    expect(screen.queryByText("Lead 1")).toBeNull();

    fireEvent.click(screen.getByText("importar-falso"));

    expect(await screen.findByText("Lead 1")).toBeTruthy();
    expect(vi.mocked(apiClient.get).mock.calls.filter(([p]) => p === "/api/v1/cold-call")).toHaveLength(2);
  });
});

describe("each row's delete button has a 44 px target on mobile", () => {
  it("size-11 below lg, compact only from lg upward", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { funil: FUNIL, roteiro: "", leads: [lead(1)] } });
    render(comQuery(<ColdCall />));
    const lixeira = await screen.findByRole("button", { name: "Remove from the queue: Lead 1" });
    const classes = lixeira.className.split(/\s+/);
    expect(classes).toContain("size-11");
    expect(classes).toContain("lg:size-8");
    // Nothing overrides size-11 to shrink the mobile target.
    expect(classes.filter((c) => /^(p-1|size-[0-9]|h-[0-9]|w-[0-9])$/.test(c) && c !== "size-11")).toEqual([]);
  });
});

describe("the outcome for a person who does not receive calls", () => {
  for (const motivo of ["bloqueado", "pessoal", "anonimizado"] as const) {
    it(`${motivo}: the selector stays disabled with the reason shown`, () => {
      const aoMudar = vi.fn();
      render(<SeletorDoResultado valor={null} aoMudar={aoMudar} naoLigar={motivo} />);
      const seletor = screen.getByTestId("resultado-cold-call") as HTMLSelectElement;
      expect(seletor.disabled).toBe(true);
      expect(screen.getByTestId("motivo-sem-resultado").textContent).toContain("Do not call");
      expect(seletor.getAttribute("aria-describedby")).toBe("resultado-cold-call-motivo");
    });
  }

  it("control: a regular contact selects the outcome normally", () => {
    const aoMudar = vi.fn();
    render(<SeletorDoResultado valor={null} aoMudar={aoMudar} naoLigar={null} />);
    const seletor = screen.getByTestId("resultado-cold-call") as HTMLSelectElement;
    expect(seletor.disabled).toBe(false);
    expect(screen.queryByTestId("motivo-sem-resultado")).toBeNull();
    fireEvent.change(seletor, { target: { value: "nao_atendeu" } });
    expect(aoMudar).toHaveBeenCalledWith("nao_atendeu");
  });
});

describe("a person who does not receive calls arrives without a phone, and the queue keeps working", () => {
// As returned by the route: name and reason, without phone, email, address or conversation.
  const bloqueado = { ...lead(1), nao_ligar: "bloqueado", telefone: null, email: null, endereco: null, conversa_id: null };
  const dados = { data: { funil: FUNIL, roteiro: "", leads: [bloqueado, lead(2)] } };

  it("the row says \"Não ligar\" and the reason, never \"Sem telefone\", and the count includes both", async () => {
    vi.mocked(apiClient.get).mockResolvedValue(dados);
    render(comQuery(<ColdCall />));
    expect(await screen.findByText("Lead 1")).toBeTruthy();
    expect(screen.getByTestId("nao-ligar").textContent).toBe("Do not call · Asked not to be contacted");
    expect(screen.queryByText("No phone number")).toBeNull();
    expect(screen.getByRole("option", { name: "Call queue (2)" })).toBeTruthy();
  });

  it("\"Tirar da fila\" removes the lead without a phone", async () => {
    vi.mocked(apiClient.get).mockResolvedValue(dados);
    vi.mocked(apiClient.post).mockResolvedValue({});
    render(comQuery(<ColdCall />));
    fireEvent.click(await screen.findByRole("button", { name: "Remove from the queue: Lead 1" }));
    const confirmar = screen.getAllByRole("button", { name: "Remove from the queue" }).at(-1)!;
    fireEvent.click(confirmar);
    await vi.waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith("/api/v1/cold-call/resultado", { lead_id: "lead-1", resultado: "removido" }),
    );
  });

  it("\"Vamos começar\" skips the person who does not receive calls and opens the regular lead", async () => {
    vi.mocked(apiClient.get).mockResolvedValue(dados);
    render(comQuery(<ColdCall />));
    fireEvent.click(await screen.findByTestId("vamos-comecar"));
    expect((await screen.findAllByText("+55119000002")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Lead 1")).toBeNull();
  });
});

describe("Cold call: \"sao joao\" finds the lead \"São João\"", () => {
// #4167: search applied `l.titulo.toLowerCase().includes(termo)` to both raw sides
// — ignoring case but not accents. Phone matching already worked and still does.
  const saoJoao = { ...lead(1), titulo: "Padaria São João", telefone: "+5511987654321" };
  const outro = { ...lead(2), titulo: "Mercado Central", telefone: "+5511911112222" };
  const dados = { data: { funil: FUNIL, roteiro: "", leads: [saoJoao, outro] } };

  it("without an accent, the accented deal stays in the queue", async () => {
    vi.mocked(apiClient.get).mockResolvedValue(dados);
    render(comQuery(<ColdCall />));
    await screen.findByText("Padaria São João");

    const campo = screen.getByRole("textbox", { name: "Search by name or phone" });
    fireEvent.change(campo, { target: { value: "sao joao" } });

    expect(screen.getByText("Padaria São João")).toBeTruthy();
    expect(screen.queryByText("Mercado Central")).toBeNull();
  });

  it("the phone still matches after the search term goes through the rule", async () => {
    vi.mocked(apiClient.get).mockResolvedValue(dados);
    render(comQuery(<ColdCall />));
    await screen.findByText("Padaria São João");

    const campo = screen.getByRole("textbox", { name: "Search by name or phone" });
    fireEvent.change(campo, { target: { value: "8765" } });

    expect(screen.getByText("Padaria São João")).toBeTruthy();
    expect(screen.queryByText("Mercado Central")).toBeNull();
  });
});
