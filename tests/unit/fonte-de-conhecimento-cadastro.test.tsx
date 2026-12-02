import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const toastError = vi.fn();
const toastOk = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (m: string) => toastOk(m),
    error: (m: string) => toastError(m),
    info: (m: string) => toastOk(m),
  },
}));

import { NovoMaterialDialog } from "@/components/ai/NovoMaterialDialog";
import { KnowledgeSourceCard } from "@/components/ai/KnowledgeSourceCard";
import {
  ChaveDeConhecimento,
  type EstadoDaChave,
} from "@/components/ai/ChaveDeConhecimento";
import type { SourceRow } from "@/hooks/ai/useKnowledgeSources";

const CONTENT = [
  "## Pergunta: Qual o prazo de entrega?",
  "## Resposta: De 2 a 3 dias úteis.",
].join("\n");

function dublarFetch() {
  const spy = vi.fn(
    async (urlLocal: string, initLocal?: RequestInit) =>
      new Response(JSON.stringify({ data: { id: "ks-1", items_count: 1 } }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", spy);
  return spy;
}

function bodySent(spy: ReturnType<typeof dublarFetch>): Record<string, unknown> {
  const init = spy.mock.calls[0]?.[1];
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

function material(over: Partial<SourceRow> = {}): SourceRow {
  return {
    id: "ks-1",
    agent_id: null,
    organization_id: "org-1",
    source_type: "faq",
    name: "Perguntas frequentes",
    status: "ready",
    last_index_status: "success",
    last_index_error: null,
    last_indexed_at: new Date().toISOString(),
    chunks_count: 4,
    is_active: true,
    source_metadata: {},
    active_kb_version_id: "kbv-1",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...over,
  };
}

const KEY_OK: EstadoDaChave = {
  pode_indexar: true,
  origem: "credencial_da_organizacao",
  explicacao: "Usando a chave OpenAI cadastrada em Credenciais.",
  chave_em_uso: "Chave principal",
  avisos: [],
  provedor: "openai",
  familia_sem_chave: null,
  pode_trocar_para: null,
  credenciais_embedding: [],
};

beforeEach(() => {
  toastError.mockReset();
  toastOk.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("NewMaterialDialog — the type chosen is the type sent", () => {
  it('type "faq" arrives in the API as "faq"', async () => {
    const spy = dublarFetch();
    render(
      <NovoMaterialDialog aberto onFechar={() => {}} onCriado={() => {}} podeIndexar />,
    );

    fireEvent.change(screen.getByTestId("material-nome"), { target: { value: "FAQ da loja" } });
    fireEvent.change(screen.getByTestId("material-conteudo"), { target: { value: CONTENT } });
    fireEvent.click(screen.getByTestId("material-criar"));

    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy.mock.calls[0]?.[0]).toBe("/api/v1/ai/knowledge/sources");
    expect(bodySent(spy)).toMatchObject({ source_type: "faq", name: "FAQ da loja" });
  });

  it('type "document" arrives in the API as "document" — never rewritten for faq', async () => {
    const spy = dublarFetch();
    render(
      <NovoMaterialDialog aberto onFechar={() => {}} onCriado={() => {}} podeIndexar />,
    );

    fireEvent.click(screen.getByTestId("material-tipo-documento"));
    fireEvent.change(screen.getByTestId("material-nome"), { target: { value: "Policy" } });
    fireEvent.change(screen.getByTestId("material-conteudo"), {
      target: { value: "# Política de troca\n\nAceitamos em 30 dias." },
    });
    fireEvent.click(screen.getByTestId("material-criar"));

    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(bodySent(spy)).toMatchObject({ source_type: "documento" });
  });

  for (const type of ["conversas", "catalogo"] as const) {
    it(`"${type}" cannot be entered by hand — it is filled in routinely`, () => {
      render(
        <NovoMaterialDialog aberto onFechar={() => {}} onCriado={() => {}} podeIndexar />,
      );


      expect(screen.getByTestId(`material-tipo-${type}`)).toBeDisabled();
    });
  }

  it("without a key, the dialog SAYS that the material will wait", () => {
    render(
      <NovoMaterialDialog
        aberto
        onFechar={() => {}}
        onCriado={() => {}}
        podeIndexar={false}
      />,
    );
    expect(screen.getByTestId("material-aviso-sem-chave")).toBeInTheDocument();
  });

  it("WITH key, wait warning does not appear (control)", () => {
    render(
      <NovoMaterialDialog aberto onFechar={() => {}} onCriado={() => {}} podeIndexar />,
    );


    expect(screen.queryByTestId("material-aviso-sem-chave")).toBeNull();
  });

  it("API error becomes server message, not fixed text", async () => {
    const spy = vi.fn(
      async (urlLocal: string, initLocal?: RequestInit) =>
        new Response(
          JSON.stringify({
            error: {
              code: "knowledge_source_name_in_use",
              message: 'Já existe um material chamado "FAQ da loja".',
            },
          }),
          { status: 409, headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", spy);

    render(
      <NovoMaterialDialog aberto onFechar={() => {}} onCriado={() => {}} podeIndexar />,
    );
    fireEvent.change(screen.getByTestId("material-nome"), { target: { value: "FAQ da loja" } });
    fireEvent.change(screen.getByTestId("material-conteudo"), { target: { value: CONTENT } });
    fireEvent.click(screen.getByTestId("material-criar"));

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(String(toastError.mock.calls[0]?.[0])).toContain("Já existe um material");
    expect(toastOk).not.toHaveBeenCalled();
  });
});

describe("KnowledgeSourceCard — only provides control where there is action", () => {
  it("Ready FAQ offers to edit content and see what the agent learned", () => {
    render(
      <KnowledgeSourceCard
        source={material()}
        usadoPor={["Suporte"]}
        onReindex={() => {}}
        onArquivar={() => {}}
        onMudou={() => {}}
      />,
    );
    expect(screen.getByTestId("material-editar-ks-1")).toBeInTheDocument();
    expect(screen.getByTestId("material-ver-ks-1")).toBeInTheDocument();
  });

  for (const type of ["conversas", "catalogo"] as const) {
    it(`"${type}" DOES NOT offer to edit content — there is nothing to paste`, () => {
      render(
        <KnowledgeSourceCard
          source={material({ source_type: type })}
          usadoPor={[]}
          onReindex={() => {}}
          onArquivar={() => {}}
          onMudou={() => {}}
        />,
      );
      expect(screen.queryByTestId("material-editar-ks-1")).toBeNull();
    });
  }

  it('"document" does NOT offer edit content — there is no question/answer to edit', () => {
    render(
      <KnowledgeSourceCard
        source={material({ source_type: "documento", name: "Exchange policy" })}
        usadoPor={[]}
        onReindex={() => {}}
        onArquivar={() => {}}
        onMudou={() => {}}
      />,
    );


    expect(screen.getByTestId("material-ks-1")).toBeInTheDocument();
    expect(screen.getByTestId("material-arquivar-ks-1")).toBeInTheDocument();
    expect(screen.queryByTestId("material-editar-ks-1")).toBeNull();
  });

  it("material without any excerpt does not offer 'see what he learned'", () => {
    render(
      <KnowledgeSourceCard
        source={material({ chunks_count: 0, last_index_status: null })}
        usadoPor={[]}
        onReindex={() => {}}
        onArquivar={() => {}}
        onMudou={() => {}}
      />,
    );

    expect(screen.queryByTestId("material-ver-ks-1")).toBeNull();
  });

  it("material that NO assistant consults is said to their face", () => {
    render(
      <KnowledgeSourceCard
        source={material()}
        usadoPor={[]}
        onReindex={() => {}}
        onArquivar={() => {}}
        onMudou={() => {}}
      />,
    );

    expect(screen.getByTestId("material-orfao-ks-1")).toBeInTheDocument();
  });

  it("Missing key appears on the card with the reason, not as 'not indexed'", () => {
    render(
      <KnowledgeSourceCard
        source={material({
          chunks_count: 0,
          last_index_status: "sem_credencial",
          last_index_error: "Falta uma chave da OpenAI para indexar.",
        })}
        usadoPor={[]}
        onReindex={() => {}}
        onArquivar={() => {}}
        onMudou={() => {}}
      />,
    );
    expect(screen.getByText("Waiting for the key")).toBeInTheDocument();
    expect(screen.getByText(/Why it wasn't included/)).toBeInTheDocument();
  });
});

describe("ChaveDeconhecimento — the alley becomes an exit", () => {
  it("without a key, warns and offers to register right there", () => {
    render(
      <ChaveDeConhecimento
        estado={{ ...KEY_OK, pode_indexar: false, chave_em_uso: null }}
        onChaveCadastrada={() => {}}
      />,
    );
    expect(screen.getByTestId("conhecimento-sem-chave")).toBeInTheDocument();


    fireEvent.click(screen.getByTestId("conhecimento-cadastrar-chave"));
    expect(screen.getByTestId("conhecimento-chave-input")).toBeInTheDocument();
  });

  it("with key, says WHICH is valid", () => {
    render(<ChaveDeConhecimento estado={KEY_OK} onChaveCadastrada={() => {}} />);
    expect(screen.getByTestId("conhecimento-chave-ok")).toBeInTheDocument();
    expect(screen.getByText(/Chave principal/)).toBeInTheDocument();
  });

  it("register OpenRouter key through the screen sends the correct provider", async () => {
    const spy = dublarFetch();
    render(
      <ChaveDeConhecimento
        estado={{ ...KEY_OK, pode_indexar: false, chave_em_uso: null }}
        onChaveCadastrada={() => {}}
      />,
    );

    fireEvent.click(screen.getByTestId("conhecimento-cadastrar-chave"));
    fireEvent.click(screen.getByTestId("conhecimento-provedor-openrouter"));
    expect(screen.getByTestId("conhecimento-chave-input")).toHaveAttribute("placeholder", "sk-or-…");
    fireEvent.change(screen.getByTestId("conhecimento-chave-input"), {
      target: { value: "chave-ficticia-openrouter" },
    });
    fireEvent.click(screen.getByTestId("conhecimento-chave-salvar"));

    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(bodySent(spy)).toMatchObject({
      provider: "openrouter",
      label: "OpenRouter key",
      api_key: "chave-ficticia-openrouter",
    });
  });
});



describe("ChaveOfKnowledge — who prepares the base", () => {
  it("register Google key through the screen sends the google provider", async () => {
    const spy = dublarFetch();
    render(
      <ChaveDeConhecimento
        estado={{ ...KEY_OK, pode_indexar: false, chave_em_uso: null, provedor: null }}
        onChaveCadastrada={() => {}}
      />,
    );

    fireEvent.click(screen.getByTestId("conhecimento-cadastrar-chave"));
    fireEvent.click(screen.getByTestId("conhecimento-provedor-google"));
    expect(screen.getByTestId("conhecimento-chave-input")).toHaveAttribute("placeholder", "AIza…");
    fireEvent.change(screen.getByTestId("conhecimento-chave-input"), {
      target: { value: "chave-ficticia-google" },
    });
    fireEvent.click(screen.getByTestId("conhecimento-chave-salvar"));

    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(bodySent(spy)).toMatchObject({ provider: "google", label: "Google key" });
  });

  it("the notice that the base is redone comes BEFORE: nothing is sent until confirmed", async () => {
    const spy = vi.fn(
      async (urlLocal: string, initLocal?: RequestInit) =>
        new Response(
          JSON.stringify({ data: { provedor: "google", mudou: true, fila: { total: 2, emitidos: 2 } } }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", spy);
    const reload = vi.fn();
    render(
      <ChaveDeConhecimento
        estado={{ ...KEY_OK, pode_trocar_para: "google" }}
        onChaveCadastrada={reload}
      />,
    );

    expect(screen.getByTestId("conhecimento-provedor")).toHaveTextContent("OpenAI");
    fireEvent.click(screen.getByTestId("conhecimento-trocar-provedor"));

    const dialog = await screen.findByTestId("conhecimento-trocar-provedor-dialogo");
    expect(dialog).toHaveTextContent("Switching to Google rebuilds the entire knowledge base");
    expect(dialog).toHaveTextContent("All the material is prepared again with the new provider.");
    expect(spy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("conhecimento-trocar-provedor-confirmar"));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    const [url, init] = spy.mock.calls[0]!;
    expect(String(url)).toContain("/api/v1/ai/knowledge/provedor");
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({ provedor: "google" });
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it("the base family key is missing: the screen says which one, and the change is explicit", () => {
    render(
      <ChaveDeConhecimento
        estado={{
          ...KEY_OK,
          pode_indexar: false,
          chave_em_uso: null,
          provedor: "google",
          familia_sem_chave: "google",
          pode_trocar_para: "openai",
        }}
        onChaveCadastrada={() => {}}
      />,
    );
    expect(screen.getByTestId("conhecimento-sem-chave")).toHaveTextContent(
      "The knowledge base is prepared by Google, and the Google key is no longer usable",
    );
    expect(screen.getByTestId("conhecimento-trocar-provedor")).toHaveTextContent(
      "Switch to OpenAI",
    );
    fireEvent.click(screen.getByTestId("conhecimento-cadastrar-chave"));
    expect(screen.getByTestId("conhecimento-provedor-google")).toBeChecked();
  });

  it("without Google key, does not offer exchange - tells where to register", () => {
    render(<ChaveDeConhecimento estado={KEY_OK} onChaveCadastrada={() => {}} />);
    expect(screen.queryByTestId("conhecimento-trocar-provedor")).toBeNull();
    expect(screen.getByTestId("conhecimento-provedor")).toHaveTextContent(
      "To use Google, register its key in",
    );
  });
});
