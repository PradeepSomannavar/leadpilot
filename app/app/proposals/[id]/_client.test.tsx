import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

import { ProposalEditorClient } from "./_client";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { get, post: vi.fn(), patch: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("./_components/AssistantPanel", () => ({ AssistantPanel: () => null }));

const PROPOSTA_BASE = {
  id: "p1",
  titulo: "Proposta X",
  condicoes: null,
  valid_until: null,
  revision: 1,
  total_cents: 1000,
  itens: [],
  moeda: "BRL",
};

function responderProposta(envelope: { data: unknown }) {
  const dado = envelope.data;
  get.mockImplementation(async (url: string) =>
    url.includes("/settings/proposal-templates")
      ? { data: [{ slug: "site_institucional", nome: "Site institucional" }] }
      : { data: dado },
  );
}

describe("ProposalEditorClient — sending outcome (D3)", () => {
  it("shows the last sending failure reason when the proposal is a draft with a recorded failure", async () => {
    responderProposta({ data: { ...PROPOSTA_BASE, status: "rascunho", ultima_falha_envio: "canal desconectado" } });
    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    await waitFor(() => expect(screen.getByText(/canal desconectado/i)).toBeInTheDocument());
  });

  it("does not show a failure warning when the draft has never failed", async () => {
    responderProposta({ data: { ...PROPOSTA_BASE, status: "rascunho", ultima_falha_envio: null } });
    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    await waitFor(() => expect(screen.getByDisplayValue("Proposta X")).toBeInTheDocument());
    expect(screen.queryByText(/The last send failed/i)).not.toBeInTheDocument();
  });

  it("shows 'na fila do WhatsApp' while sending", async () => {
    responderProposta({ data: { ...PROPOSTA_BASE, status: "enviando", ultima_falha_envio: null } });
    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    await waitFor(() => expect(screen.getByText(/In the WhatsApp queue — goes out as soon as the channel connects\./i)).toBeInTheDocument());
  });

  it("an item without a price shows 'A definir' instead of a subtotal, never R$ 0,00", async () => {
    responderProposta({
      data: {
        ...PROPOSTA_BASE,
        status: "rascunho",
        ultima_falha_envio: null,
        itens: [
          { id: "i1", product_id: null, descricao: "Item a definir", quantidade: 1, preco_unitario_cents: null, desconto_cents: 0, position: 1000 },
        ],
      },
    });
    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    expect(await screen.findByText("To be defined")).toBeInTheDocument();
  });

  it("adding a new manual item: starts with an empty price ('A definir'), not R$ 0,00", async () => {
    responderProposta({ data: { ...PROPOSTA_BASE, status: "rascunho", ultima_falha_envio: null } });
    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    const botaoAdicionar = await screen.findByRole("button", { name: /\+ Manual item/i });
    fireEvent.click(botaoAdicionar);
    const camposDePreco = screen.getAllByPlaceholderText("To be defined");
    expect(camposDePreco.length).toBeGreaterThan(0);
  });
});

describe("ProposalEditorClient — catalog price drift (N4)", () => {
  it("an item with an outdated catalog price shows the warning banner with 'Atualizar preços' and 'Ignorar aviso', honestly warning that the price changes on save either way (Important finding from the final C3b+E1 review)", async () => {
    responderProposta({
      data: {
        ...PROPOSTA_BASE,
        status: "rascunho",
        ultima_falha_envio: null,
        itens: [
          { id: "i1", product_id: "prod-1", descricao: "Item de catálogo", quantidade: 1, preco_unitario_cents: 5000, preco_catalogo_atual_cents: 6000, desconto_cents: 0, position: 1000 },
        ],
      },
    });
    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    expect(await screen.findByText(/1 item mudou de preço no catálogo/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Update prices/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Keep$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ignore warning/i })).toBeInTheDocument();
    expect(screen.getByText(/o preço do catálogo será aplicado de qualquer forma/i)).toBeInTheDocument();
  });

  it("clicking 'Atualizar preços' replaces the item's preco_unitario_cents with the current catalog value locally (does not save automatically)", async () => {
    responderProposta({
      data: {
        ...PROPOSTA_BASE,
        status: "rascunho",
        ultima_falha_envio: null,
        itens: [
          { id: "i1", product_id: "prod-1", descricao: "Item de catálogo", quantidade: 1, preco_unitario_cents: 5000, preco_catalogo_atual_cents: 6000, desconto_cents: 0, position: 1000 },
        ],
      },
    });
    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /Update prices/i }));
    // 6000/100 = 60 no input de preço (desabilitado para item de catálogo, mas exibe o valor).
    expect(screen.getByDisplayValue("60")).toBeInTheDocument();
    // local: não chamou PATCH sozinho.
    expect(vi.mocked(apiClient.patch)).not.toHaveBeenCalled();
  });

  it("no items with drift: does not show the banner", async () => {
    responderProposta({
      data: {
        ...PROPOSTA_BASE,
        status: "rascunho",
        ultima_falha_envio: null,
        itens: [
          { id: "i1", product_id: "prod-1", descricao: "Item de catálogo", quantidade: 1, preco_unitario_cents: 5000, preco_catalogo_atual_cents: 5000, desconto_cents: 0, position: 1000 },
        ],
      },
    });
    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    await waitFor(() => expect(screen.getByDisplayValue("Proposta X")).toBeInTheDocument());
    expect(screen.queryByText(/mudou de preço no catálogo/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/mudaram de preço no catálogo/i)).not.toBeInTheDocument();
  });
});

describe("ProposalEditorClient — C1: sending requires a confirmed template", () => {
  it("without template_slug, the 'Enviar ao cliente' button is disabled and the reason appears on screen", async () => {
    responderProposta({ data: { ...PROPOSTA_BASE, status: "rascunho", ultima_falha_envio: null, template_slug: null } });
    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Send to client/i })).toBeDisabled());
    expect(screen.getByText(/Choose and confirm the proposal's template before sending/i)).toBeInTheDocument();
  });

  it("with template_slug, the button is available and the warning disappears", async () => {
    responderProposta({ data: { ...PROPOSTA_BASE, status: "rascunho", ultima_falha_envio: null, template_slug: "site_institucional" } });
    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Send to client/i })).toBeEnabled());
    expect(screen.queryByText(/Choose and confirm the proposal's template before sending/i)).not.toBeInTheDocument();
  });
});

describe("ProposalEditorClient — C2: see what the customer receives", () => {
  it("the button exists in any status (read-only: does not require a draft)", async () => {
    for (const status of ["rascunho", "enviada", "aceita"]) {
      responderProposta({ data: { ...PROPOSTA_BASE, status, ultima_falha_envio: null, template_slug: "site_institucional" } });
      const { unmount } = render(<ProposalEditorClient id="p1" podeEditar={true} />);
      expect(await screen.findByRole("button", { name: /See how the client receives it/i })).toBeInTheDocument();
      unmount();
    }
  });

  it("success: opens the PDF in a new tab without reloading the page", async () => {
    responderProposta({ data: { ...PROPOSTA_BASE, status: "rascunho", ultima_falha_envio: null, template_slug: "site_institucional" } });
    // jsdom não implementa `URL.createObjectURL` — o duviê é instalado à mão e
    // desfeito no fim, senão ele vaza para os outros testes do arquivo.
    const createObjectURLOriginal = URL.createObjectURL;
    const abrirOriginal = window.open;
    const criarUrl = vi.fn(() => "blob:previa");
    const abrir = vi.fn();
    URL.createObjectURL = criarUrl;
    window.open = abrir;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, blob: async () => new Blob(["%PDF"]) }) as unknown as Response),
    );
    try {
      render(<ProposalEditorClient id="p1" podeEditar={true} />);
      fireEvent.click(await screen.findByRole("button", { name: /See how the client receives it/i }));
      await waitFor(() => expect(abrir).toHaveBeenCalledWith("blob:previa", "_blank", "noopener"));
    } finally {
      URL.createObjectURL = createObjectURLOriginal;
      window.open = abrirOriginal;
      vi.unstubAllGlobals();
    }
  });

  it("422 rejection: shows the JSON body's message in the screen's error block", async () => {
    responderProposta({ data: { ...PROPOSTA_BASE, status: "rascunho", ultima_falha_envio: null, template_slug: "site_institucional" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { code: "validation_failed", message: "Choose and confirm the proposal's template before sending." } }), {
          status: 422,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /See how the client receives it/i }));
    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent(/Choose and confirm the proposal's template before sending\./i);
    vi.unstubAllGlobals();
  });

  it("a non-JSON body shows the generic sentence, never silence", async () => {
    responderProposta({ data: { ...PROPOSTA_BASE, status: "rascunho", ultima_falha_envio: null, template_slug: "site_institucional" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>502</html>", { status: 502, headers: { "Content-Type": "text/html" } })),
    );
    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /See how the client receives it/i }));
    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("Could not generate the preview right now.");
    vi.unstubAllGlobals();
  });
});

describe("ProposalEditorClient — revising creates v2 (D4)", () => {
  it("a sent proposal shows the 'Revisar esta proposta' button", async () => {
    responderProposta({ data: { ...PROPOSTA_BASE, status: "enviada", ultima_falha_envio: null } });
    render(<ProposalEditorClient id="prop-1" podeEditar={false} />);
    expect(await screen.findByRole("button", { name: /Review this proposal/i })).toBeInTheDocument();
  });

  it("clicking 'Revisar esta proposta' calls the route and navigates to v2", async () => {
    responderProposta({ data: { ...PROPOSTA_BASE, id: "prop-1", status: "enviada", ultima_falha_envio: null } });
    const mockPost = vi.mocked(apiClient.post).mockResolvedValue({ data: { id: "v2-id" } } as never);
    render(<ProposalEditorClient id="prop-1" podeEditar={false} />);
    const botao = await screen.findByRole("button", { name: /Review this proposal/i });
    fireEvent.click(botao);
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith("/api/v1/proposals/prop-1/revise", {}));
  });

  it("a draft/accepted/rejected/expired proposal does NOT show the revise button", async () => {
    for (const status of ["rascunho", "aceita", "recusada", "vencida"]) {
      responderProposta({ data: { ...PROPOSTA_BASE, status, ultima_falha_envio: null } });
      const { unmount } = render(<ProposalEditorClient id="prop-1" podeEditar={false} />);
      await waitFor(() => expect(screen.getByDisplayValue("Proposta X")).toBeInTheDocument());
      expect(screen.queryByRole("button", { name: /Review this proposal/i })).not.toBeInTheDocument();
      unmount();
    }
  });
});

const ITEM_DE_REFERENCIA = {
  id: "i1",
  product_id: null,
  descricao: "Site institucional",
  quantidade: 1,
  preco_unitario_cents: 500000,
  desconto_cents: 0,
  position: 1000,
};

function rascunhoComItens(itens: unknown[]) {
  responderProposta({
    data: {
      ...PROPOSTA_BASE,
      status: "rascunho",
      ultima_falha_envio: null,
      template_slug: "site_institucional",
      itens,
    },
  });
}

describe("ProposalEditorClient — what actually goes into PATCH", () => {
  beforeEach(() => {
    get.mockReset();
    vi.mocked(apiClient.patch).mockReset();
    vi.mocked(apiClient.post).mockReset();
  });

  it("a blank row (no description or price) is DISCARDED: PATCH excludes it", async () => {
    // A linha existe porque alguém clicou "+ Item à mão" e não escreveu nada.
    // Mandá-la é jogar fora a gravação inteira por um resíduo de formulário.
    rascunhoComItens([ITEM_DE_REFERENCIA]);
    const patch = vi
      .mocked(apiClient.patch)
      .mockResolvedValue({ data: { id: "p1", revision: 2, total_cents: 500000 } } as never);

    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /\+ Manual item/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));

    await waitFor(() => expect(patch).toHaveBeenCalled());
    const gravado = patch.mock.calls[0]![1] as { itens: Array<{ descricao: string }> };
    expect(gravado.itens).toHaveLength(1);
    expect(gravado.itens[0]!.descricao).toBe("Site institucional");
  });

  it("an item with a price and NO description is not sent: the screen reports its number", async () => {
    // Preço sem nome é proposta pela metade, e apagar a linha seria apagar o
    // dinheiro que a pessoa já digitou. A tela recusa e aponta qual é.
    rascunhoComItens([
      ITEM_DE_REFERENCIA,
      { ...ITEM_DE_REFERENCIA, id: "i2", descricao: "", preco_unitario_cents: 120000, position: 2000 },
    ]);
    const patch = vi.mocked(apiClient.patch);

    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Save$/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Fill in the description for item 2.");
    expect(patch).not.toHaveBeenCalled();
  });

  it("422 with `details` shows the rejected FIELD, not the revision-conflict sentence", async () => {
    rascunhoComItens([ITEM_DE_REFERENCIA]);
    vi.mocked(apiClient.patch).mockRejectedValue(
      new ApiError(
        422,
        "validation_failed",
        { formErrors: [], fieldErrors: { "itens.0.descricao": ["Too small"] } },
        "req-1",
        "Invalid fields.",
      ),
    );

    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Save$/ }));

    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("The server rejected these fields: item 1 · descricao.");
    // A frase antiga descrevia o 409 e era falsa aqui.
    expect(alerta).not.toHaveTextContent(/recarregue antes de editar/i);
  });
});

describe("ProposalEditorClient — Enviar sends what is ON SCREEN", () => {
  beforeEach(() => {
    get.mockReset();
    vi.mocked(apiClient.patch).mockReset();
    vi.mocked(apiClient.post).mockReset();
  });

  const COM_PRECO_A_DIGITAR = {
    ...ITEM_DE_REFERENCIA,
    preco_unitario_cents: null,
  };

  it("unsaved changes: PATCH happens BEFORE the sending POST", async () => {
    const ordem: string[] = [];
    rascunhoComItens([COM_PRECO_A_DIGITAR]);
    const patch = vi.mocked(apiClient.patch).mockImplementation(async () => {
      ordem.push("patch");
      return { data: { id: "p1", revision: 2, total_cents: 120000 } } as never;
    });
    const post = vi.mocked(apiClient.post).mockImplementation(async (url: string) => {
      ordem.push(`post ${url}`);
      return { data: { id: "p1", numero: 1, ano: 2026, message_id: "m1" } } as never;
    });

    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    fireEvent.change(await screen.findByPlaceholderText("To be defined"), { target: { value: "1200" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to client" }));

    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(ordem).toEqual(["patch", "post /api/v1/proposals/p1/send"]);
    const gravado = patch.mock.calls[0]![1] as { itens: Array<{ preco_unitario_cents: number }> };
    expect(gravado.itens[0]!.preco_unitario_cents).toBe(120000);
  });

  it("without changes, Enviar goes directly to POST (does not save unchanged data)", async () => {
    const ordem: string[] = [];
    rascunhoComItens([ITEM_DE_REFERENCIA]);
    const patch = vi.mocked(apiClient.patch);
    const post = vi.mocked(apiClient.post).mockImplementation(async (url: string) => {
      ordem.push(`post ${url}`);
      return { data: { id: "p1", numero: 1, ano: 2026, message_id: "m1" } } as never;
    });

    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send to client" }));

    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(patch).not.toHaveBeenCalled();
    expect(ordem).toEqual(["post /api/v1/proposals/p1/send"]);
  });

  it("if saving fails, sending does NOT proceed — sending the old draft is worse than not sending", async () => {
    rascunhoComItens([COM_PRECO_A_DIGITAR]);
    vi.mocked(apiClient.patch).mockRejectedValue(
      new ApiError(409, "proposal_context_stale", undefined, "req-1", "A proposta mudou."),
    );
    const post = vi.mocked(apiClient.post);

    render(<ProposalEditorClient id="p1" podeEditar={true} />);
    fireEvent.change(await screen.findByPlaceholderText("To be defined"), { target: { value: "1200" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to client" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Reload before editing\./i);
    expect(post).not.toHaveBeenCalled();
  });
});
