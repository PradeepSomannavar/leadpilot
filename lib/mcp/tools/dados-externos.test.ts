import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/external-db/acesso", () => ({ abrirAcesso: vi.fn() }));

import { abrirAcesso } from "@/lib/external-db/acesso";
import type { Dialeto } from "@/lib/external-db/dialeto";
import { FonteNaoLiberadaError } from "@/lib/external-db/dialeto";
import { LeituraInvalidaError, montarConsulta } from "@/lib/external-db/leitura";
import type { ConexaoExterna, TabelaExterna } from "@/lib/external-db/types";
import type { McpContext } from "@/lib/mcp/types";
import { criarProcedenciaDeImagens } from "@/lib/agent-engine/agent/imagem-por-url";

import { crmDescribeExternalData, crmQueryExternalData, motivoDoVazioExterno } from "./dados-externos";


const dialect = {
  listarTabelas: vi.fn(),
  colunasDaTabela: vi.fn(),
  lerTabela: vi.fn(),
  catalogoCompleto: vi.fn(),
  schemaDasReceitas: vi.fn(() => "public"),
  executarReceita: vi.fn(),
} satisfies { [K in keyof Dialeto]: ReturnType<typeof vi.fn> };
const listTables = dialect.listarTabelas;
const columnsOfTable = dialect.colunasDaTabela;
const readTable = dialect.lerTabela;

const CONNECTION: ConexaoExterna = {
  id: "conn-1",
  organizationId: "org-1",
  dbType: "postgres",
  label: "Outro CRM",
  host: "db.exemplo.com",
  port: 5432,
  database: "outro_crm",
  username: "leitor",
  password: "segredo",
  sslMode: "require",
  maxRows: 200,
  maxFilters: 20,
  maxResponseBytes: 30_000,
  chaveDoCliente: null,
  sourceMode: "all",
  fontes: [],
  versao: "2026-09-11T00:00:00.000Z",
};

const TABLE: TabelaExterna = {
  schema: "public",
  nome: "assinaturas",
  tipo: "tabela",
  colunas: [
    { nome: "id", tipo: "uuid", nulavel: false, posicao: 1 },
    { nome: "status", tipo: "text", nulavel: true, posicao: 2 },
  ],
  chavePrimaria: ["id"],
  estimativaLinhas: 4200,
};

function ctxFake(
  connections: Array<{ id: string; label: string; db_type: string }> = [{ id: "conn-1", label: "Outro CRM", db_type: "postgres" }],
) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: async () => ({ data: connections, error: null }),
  };
  return {
    organizationId: "org-1",
    role: "agent",
    actor: { type: "ai_agent", id: "agent-1" },
    apiTokenId: "tok-1",
    requestId: "req-1",
    supabase: { from: () => chain },
  } as unknown as McpContext;
}

beforeEach(() => {
  vi.mocked(abrirAcesso).mockReset();
  vi.mocked(listTables).mockReset();
  vi.mocked(columnsOfTable).mockReset();
  vi.mocked(readTable).mockReset();
  vi.mocked(abrirAcesso).mockResolvedValue({ ok: true, conexao: CONNECTION, dialeto: dialect as unknown as Dialeto });
  vi.mocked(listTables).mockResolvedValue([TABLE]);
  vi.mocked(columnsOfTable).mockResolvedValue(new Set(["id", "status"]));
});

describe("crm_describe_external_data", () => {
  it("é reading and nãthe exige role acima of the agent", () => {
    expect(crmDescribeExternalData.category).toBe("read");
    expect(crmDescribeExternalData.requiresScope).toBe("mcp:read");
    expect(crmDescribeExternalData.requiresRole).toBe("agent");
  });

  it("resolve the única conexãthe ativa and descreve the tabelas", async () => {
    const r = (await crmDescribeExternalData.handler({}, ctxFake())) as Record<string, unknown>;
    expect(r.tabelas).toHaveLength(1);
    expect((r.tabelas as TabelaExterna[])[0]?.nome).toBe("assinaturas");
    expect((r.tabelas as Array<{ chave: string[] }>)[0]?.chave).toEqual(["id"]);
  });

  it("the resposta traz the motor of the conexãthe", async () => {
    const r = (await crmDescribeExternalData.handler({}, ctxFake())) as Record<string, unknown>;
    expect((r.conexao as { motor: string }).motor).toBe("postgres");
  });

  it("filtra by name of tabela and returns vazio when nãthe acha", async () => {
    const tables = [
      TABLE,
      { ...TABLE, nome: "pedidos", chavePrimaria: ["id"] },
    ];
    vi.mocked(listTables).mockResolvedValue(tables);

    const ok = (await crmDescribeExternalData.handler({ tabela: "ped" }, ctxFake())) as Record<
      string,
      unknown
    >;
    expect((ok.tabelas as TabelaExterna[]).map((t) => t.nome)).toEqual(["pedidos"]);

    const nothing = (await crmDescribeExternalData.handler({ tabela: "inexistente" }, ctxFake())) as Record<
      string,
      unknown
    >;
    expect(nothing.erro).toBe("tabela_nao_encontrada");
  });

  it("with more of the conexãthe and without id, pede for escolher", async () => {
    const ctx = ctxFake([
      { id: "a", label: "A", db_type: "postgres" },
      { id: "b", label: "B", db_type: "postgres" },
    ]);
    const r = (await crmDescribeExternalData.handler({}, ctx)) as Record<string, unknown>;
    expect(r.erro).toBe("conexao_ambigua");
    expect(r.conexoes).toEqual([
      { id: "a", label: "A", motor: "postgres" },
      { id: "b", label: "B", motor: "postgres" },
    ]);
  });

  it("without conexãthe ativa, explica in vez of lançar", async () => {
    const r = (await crmDescribeExternalData.handler({}, ctxFake([]))) as Record<string, unknown>;
    expect(r.erro).toBe("sem_conexao");
  });

  it("módulo disabled in the hora of abrir the acesso: message própria, nãthe the 'nãthe foi possível' genérico", async () => {
    vi.mocked(abrirAcesso).mockResolvedValue({ ok: false, motivo: "modulo_desligado" });
    const r = (await crmDescribeExternalData.handler({}, ctxFake())) as Record<string, unknown>;
    expect(r.erro).toBe("acesso_negado");
    expect(String(r.mensagem)).toContain("the external database is turned off on this installation; whoever administers the server needs to turn on the module in Admin › System.");
    expect(String(r.mensagem)).not.toBe("couldn't open the connection.");
  });
});

describe("crm_query_external_data", () => {
  it("é reading, usa scope of reading and redige the valores of filtro in the audit", () => {
    expect(crmQueryExternalData.category).toBe("read");
    expect(crmQueryExternalData.requiresScope).toBe("mcp:read");
    const written = crmQueryExternalData.redigirParaAuditoria?.({
      tabela: "assinaturas",
      filtros: [{ coluna: "email", operador: "eq", valor: "cliente@exemplo.com" }],
    }) as { filtros: Array<Record<string, unknown>> };
    expect(written.filtros[0]).toEqual({ coluna: "email", operador: "eq" });
    expect(JSON.stringify(written)).not.toContain("cliente@exemplo.com");
  });

  it("rejection tabela inexistente without tocar in the database", async () => {
    vi.mocked(columnsOfTable).mockResolvedValue(null);
    const r = (await crmQueryExternalData.handler(
      { connection_id: "conn-1", schema: "public", tabela: "nao_existe", limite: 20 },
      ctxFake(),
    )) as Record<string, unknown>;
    expect(r.erro).toBe("tabela_nao_encontrada");
    expect(readTable).not.toHaveBeenCalled();
  });

  it("pedido inválido (coluna/operador) vira error of ensino, nãthe exceçãthe", async () => {
    vi.mocked(readTable).mockRejectedValue(new LeituraInvalidaError("coluna_inexistente:senha"));
    const r = (await crmQueryExternalData.handler(
      {
        connection_id: "conn-1",
        schema: "public",
        tabela: "assinaturas",
        filtros: [{ coluna: "senha", operador: "eq", valor: "x" }],
        limite: 20,
      },
      ctxFake(),
    )) as Record<string, unknown>;
    expect(r.erro).toBe("pedido_invalido");
  });

  it("the célula chega inteira to the result: the coluna of foto counts how procedência, the descriçãthe nãthe", async () => {
    const photo = "https://exemplo.test/casas/1.jpg";
    vi.mocked(readTable).mockResolvedValue({
      colunas: ["id", "foto", "descricao"],
      linhas: [{ id: "1", foto: photo, descricao: "Veja https://exemplo.test/casas/2.jpg" }],
      limite: 20,
      offset: 0,
    });
    const r = await crmQueryExternalData.handler(
      { connection_id: "conn-1", schema: "public", tabela: "assinaturas", limite: 20 },
      ctxFake(),
    );
    const provenance = criarProcedenciaDeImagens();
    provenance.registrar(r, {});
    expect(provenance.viu(photo)).toBe(true);
    expect(provenance.viu("https://exemplo.test/casas/2.jpg")).toBe(false);
  });

  it("returns the rows and marca truncagem by orçamento of bytes", async () => {
    const huge = { id: "1", status: "x".repeat(20_000) };
    vi.mocked(readTable).mockResolvedValue({
      colunas: ["id", "status"],
      linhas: [huge, huge],
      limite: 20,
      offset: 0,
    });
    const r = (await crmQueryExternalData.handler(
      { connection_id: "conn-1", schema: "public", tabela: "assinaturas", limite: 20 },
      ctxFake(),
    )) as Record<string, unknown>;
    expect(r.linhas).toHaveLength(1);
    expect(r.truncado).toBe(true);
    expect(r.aviso).toBeTruthy();
  });

  it("the resposta traz the motor of the conexãthe", async () => {
    vi.mocked(readTable).mockResolvedValue({ colunas: ["id"], linhas: [], limite: 20, offset: 0 });
    const r = (await crmQueryExternalData.handler(
      { connection_id: "conn-1", schema: "public", tabela: "assinaturas", limite: 20 },
      ctxFake(),
    )) as Record<string, unknown>;
    expect((r.conexao as { motor: string }).motor).toBe("postgres");
  });

  it("descobre the schema when ele nãthe é informado and há só the candidata", async () => {
    vi.mocked(readTable).mockResolvedValue({ colunas: ["id"], linhas: [], limite: 20, offset: 0 });
    const r = (await crmQueryExternalData.handler(
      { connection_id: "conn-1", tabela: "assinaturas", limite: 20 },
      ctxFake(),
    )) as Record<string, unknown>;
    expect(r.schema).toBe("public");
    expect(r.aviso).toBeTruthy();
  });

  it("usa the teto of rows of the CONEXÃthe, nãthe the pedido by the model", async () => {
    vi.mocked(abrirAcesso).mockResolvedValue({
      ok: true,
      conexao: { ...CONNECTION, maxRows: 150 },
      dialeto: dialect as unknown as Dialeto,
    });
    vi.mocked(readTable).mockResolvedValue({ colunas: ["id"], linhas: [], limite: 150, offset: 0 });

    await crmQueryExternalData.handler(
      { connection_id: "conn-1", schema: "public", tabela: "assinaturas", limite: 5000 },
      ctxFake(),
    );

    const call = vi.mocked(readTable).mock.calls[0];
    expect((call?.[0] as { limite: number } | undefined)?.limite).toBe(150);
    expect(call?.[2]).toEqual({ limiteMax: 150 });
  });

  it("rejection when the filtros passam of the teto of the CONEXÃthe", async () => {
    vi.mocked(abrirAcesso).mockResolvedValue({
      ok: true,
      conexao: { ...CONNECTION, maxFilters: 2 },
      dialeto: dialect as unknown as Dialeto,
    });
    const r = (await crmQueryExternalData.handler(
      {
        connection_id: "conn-1",
        schema: "public",
        tabela: "assinaturas",
        filtros: [
          { coluna: "id", operador: "eq", valor: 1 },
          { coluna: "status", operador: "eq", valor: "ok" },
          { coluna: "id", operador: "ne", valor: 2 },
        ],
        limite: 20,
      },
      ctxFake(),
    )) as Record<string, unknown>;
    expect(r.erro).toBe("limite_de_filtros");
    expect(readTable).not.toHaveBeenCalled();
  });

  it("filtro of comparaçãthe without valor vira error of ensino, NEVER catálogo inteiro", async () => {
    const r = (await crmQueryExternalData.handler(
      {
        connection_id: "conn-1",
        schema: "public",
        tabela: "assinaturas",
        filtros: [{ coluna: "status", operador: "contem" }],
        limite: 20,
      },
      ctxFake(),
    )) as Record<string, unknown>;
    expect(r.erro).toBe("filtro_sem_valor");
    expect(String(r.mensagem)).toContain("valor");

    expect(readTable).not.toHaveBeenCalled();
  });

  it("`nulo`/`nao_nulo` continuam válidos without valor (ausência by definiçãthe)", async () => {
    vi.mocked(readTable).mockResolvedValue({ colunas: ["id"], linhas: [], limite: 20, offset: 0 });
    const r = (await crmQueryExternalData.handler(
      {
        connection_id: "conn-1",
        schema: "public",
        tabela: "assinaturas",
        filtros: [{ coluna: "status", operador: "nao_nulo" }],
        limite: 20,
      },
      ctxFake(),
    )) as Record<string, unknown>;
    expect(r.erro).toBeUndefined();
    expect(readTable).toHaveBeenCalled();
  });

  it("filtro that nãthe casa nada returns vazio, NEVER the tabela without the filtro", async () => {
    // A 2ª leitura teria linha: é o registro de outra pessoa que não pode vazar.
    vi.mocked(readTable)
      .mockResolvedValueOnce({ colunas: ["id"], linhas: [], limite: 20, offset: 0 })
      .mockResolvedValue({ colunas: ["id"], linhas: [{ id: "de-outra-pessoa" }], limite: 20, offset: 0 });
    const r = (await crmQueryExternalData.handler(
      {
        connection_id: "conn-1",
        schema: "public",
        tabela: "assinaturas",
        filtros: [{ coluna: "status", operador: "eq", valor: "nao-existe" }],
        limite: 20,
      },
      ctxFake(),
    )) as Record<string, unknown>;
    expect(r.linhas).toEqual([]);
    expect(r.filtro_sem_resultado).toBeTruthy();
    expect(readTable).toHaveBeenCalledTimes(1);
    expect(vi.mocked(readTable).mock.calls[0]![0].filtros).toHaveLength(1);
  });

  describe("name of the tabela with maiúscula", () => {
    const REQUEST: TabelaExterna = { ...TABLE, nome: "Pedido" };

    beforeEach(() => {
      vi.mocked(listTables).mockResolvedValue([REQUEST]);

      vi.mocked(columnsOfTable).mockImplementation(async (_schema, table) =>
        table === "Pedido" ? new Set(["id", "status"]) : null,
      );
      vi.mocked(readTable).mockResolvedValue({ colunas: ["id"], linhas: [{ id: "1" }], limite: 20, offset: 0 });
    });

    it("without schema: acha `Pedido` pedido how `pedido` and consulta by the name real", async () => {
      const r = (await crmQueryExternalData.handler(
        { connection_id: "conn-1", tabela: "pedido", limite: 20 },
        ctxFake(),
      )) as Record<string, unknown>;
      expect(r.erro).toBeUndefined();
      expect(r.tabela).toBe("Pedido");
      expect(vi.mocked(readTable).mock.calls[0]![0].tabela).toBe("Pedido");
    });

    it("with schema informado and tabela in minúscula: cai in the catálogo and usa the name real", async () => {
      const r = (await crmQueryExternalData.handler(
        { connection_id: "conn-1", schema: "public", tabela: "pedido", limite: 20 },
        ctxFake(),
      )) as Record<string, unknown>;
      expect(r.erro).toBeUndefined();
      expect(r.tabela).toBe("Pedido");
      expect(vi.mocked(readTable).mock.calls[0]![0].tabela).toBe("Pedido");
    });

    it("duas candidatas in schemas diferentes: continues preferindo `public` and returns the name of the escolhida", async () => {
      vi.mocked(listTables).mockResolvedValue([
        { ...TABLE, schema: "outro", nome: "pedido" },
        { ...TABLE, schema: "public", nome: "Pedido" },
      ]);
      vi.mocked(columnsOfTable).mockImplementation(async (schema, table) =>
        schema === "public" && table === "Pedido" ? new Set(["id"]) : schema === "outro" && table === "pedido" ? new Set(["id"]) : null,
      );
      const r = (await crmQueryExternalData.handler(
        { connection_id: "conn-1", tabela: "PEDIDO", limite: 20 },
        ctxFake(),
      )) as Record<string, unknown>;
      expect(r.schema).toBe("public");
      expect(r.tabela).toBe("Pedido");
    });

    it("`Pedido` and `pedido` in the same schema: quem pede `pedido` lê `pedido`, nãthe the vizinha of outra caixa", async () => {
      vi.mocked(listTables).mockResolvedValue([
        { ...TABLE, schema: "public", nome: "Pedido" },
        { ...TABLE, schema: "public", nome: "pedido" },
      ]);
      vi.mocked(columnsOfTable).mockImplementation(async (schema, table) =>
        schema === "public" && (table === "Pedido" || table === "pedido") ? new Set(["id"]) : null,
      );
      await crmQueryExternalData.handler({ connection_id: "conn-1", tabela: "pedido", limite: 20 }, ctxFake());
      expect(vi.mocked(readTable).mock.calls[0]![0].tabela).toBe("pedido");
    });

    it("tabela that nãthe existe in none caixa continues `tabela_nao_encontrada`", async () => {
      const r = (await crmQueryExternalData.handler(
        { connection_id: "conn-1", tabela: "fatura", limite: 20 },
        ctxFake(),
      )) as Record<string, unknown>;
      expect(r.erro).toBe("tabela_nao_encontrada");
      expect(readTable).not.toHaveBeenCalled();
    });
  });
});

describe("motivoDoVazioExterno — the audit nãthe conta error how success (#484)", () => {
  it("error devolvido to the model and consulta without row viram reason; resposta with row, nãthe", () => {
    expect(motivoDoVazioExterno({ erro: "acesso_negado", mensagem: "x" })).toBe("acesso_negado");
    expect(motivoDoVazioExterno({ linhas: [], linhas_devolvidas: 0 })).toBe("nenhuma_linha");
    expect(motivoDoVazioExterno({ linhas: [{ id: 1 }], linhas_devolvidas: 1 })).toBeNull();
    expect(motivoDoVazioExterno({ tabelas: [] })).toBeNull();
    expect(crmQueryExternalData.motivoDoVazio).toBe(motivoDoVazioExterno);
    expect(crmDescribeExternalData.motivoDoVazio).toBe(motivoDoVazioExterno);
  });
});

describe("crm_query_external_data durante the conversation: só the rows of the cliente", () => {

  // do cadastro do contato, nunca do modelo.
  const REQUEST = { connection_id: "conn-1", schema: "public", tabela: "assinaturas", limite: 20 };
  const WITH_KEY: ConexaoExterna = { ...CONNECTION, chaveDoCliente: { coluna: "telefone", tipo: "phone" } };


  function ctxOfShift(contact: { phone_number: string | null; email: string | null } | null) {
    const eq: Array<[string, unknown]> = [];
    const chain = {
      select: () => chain,
      eq: (c: string, v: unknown) => {
        eq.push([c, v]);
        return chain;
      },
      order: async () => ({ data: [{ id: "conn-1", label: "Outro CRM" }], error: null }),
      maybeSingle: async () => ({ data: contact, error: null }),
    };
    const ctx = { ...ctxFake(), contatoDoTurno: "contato-1", supabase: { from: () => chain } } as unknown as McpContext;
    return { ctx, eq };
  }

  beforeEach(() => {
    vi.mocked(columnsOfTable).mockResolvedValue(new Set(["id", "status", "telefone", "email"]));
    vi.mocked(readTable).mockResolvedValue({ colunas: ["id"], linhas: [], limite: 20, offset: 0 });
  });

  it("conexãthe without the coluna configurada: the consulta continues how before, without filtro of the cliente", async () => {
    const { ctx, eq } = ctxOfShift({ phone_number: "+5511999998888", email: null });
    const r = (await crmQueryExternalData.handler(REQUEST, ctx)) as Record<string, unknown>;
    expect(r.erro).toBeUndefined();
    expect(vi.mocked(readTable).mock.calls[0]![0].filtros).toEqual([]);

    expect(eq).not.toContainEqual(["id", "contato-1"]);
  });

  it("with the coluna configurada, the filtro of the cliente enters junto with the of the model", async () => {
    vi.mocked(abrirAcesso).mockResolvedValue({ ok: true, conexao: WITH_KEY, dialeto: dialect as unknown as Dialeto });
    const { ctx, eq } = ctxOfShift({ phone_number: "+5511999998888", email: null });
    // O modelo tenta o telefone de OUTRA pessoa: o filtro dele soma, não substitui.
    await crmQueryExternalData.handler(
      { ...REQUEST, filtros: [{ coluna: "telefone", operador: "eq", valor: "5521988887777" }] },
      ctx,
    );
    expect(eq).toEqual(
      expect.arrayContaining([
        ["organization_id", "org-1"],
        ["id", "contato-1"],
      ]),
    );
    const request = vi.mocked(readTable).mock.calls[0]![0];
    expect(request.filtros).toEqual([
      { coluna: "telefone", operador: "eq", valor: "5521988887777" },
      { coluna: "telefone", operador: "in", valor: ["+5511999998888", "5511999998888", "11999998888"] },
    ]);
    // Parametrizado: o telefone do cliente vai nos values, nunca no texto do SQL.
    const sql = montarConsulta(request, new Set(["id", "status", "telefone"]));
    expect(sql.text).toContain('"telefone" in ($2, $3, $4)');
    expect(sql.text).not.toContain("5511999998888");
    expect(sql.text).toContain(" and ");
  });

  it("by and-mail, the valor é the of the contact (and the forma minúscula)", async () => {
    vi.mocked(abrirAcesso).mockResolvedValue({
      ok: true,
      conexao: { ...CONNECTION, chaveDoCliente: { coluna: "email", tipo: "email" } },
      dialeto: dialect as unknown as Dialeto,
    });
    const { ctx } = ctxOfShift({ phone_number: null, email: "Ana@Loja.com" });
    await crmQueryExternalData.handler(REQUEST, ctx);
    expect(vi.mocked(readTable).mock.calls[0]![0].filtros).toEqual([
      { coluna: "email", operador: "in", valor: ["Ana@Loja.com", "ana@loja.com"] },
    ]);
  });

  it("tabela without the coluna of the cliente: rejection in vez of read without the filtro", async () => {
    vi.mocked(abrirAcesso).mockResolvedValue({ ok: true, conexao: WITH_KEY, dialeto: dialect as unknown as Dialeto });
    vi.mocked(columnsOfTable).mockResolvedValue(new Set(["id", "status"]));
    const { ctx } = ctxOfShift({ phone_number: "+5511999998888", email: null });
    const r = (await crmQueryExternalData.handler(REQUEST, ctx)) as Record<string, unknown>;
    expect(r.erro).toBe("tabela_sem_identificador_do_cliente");
    expect(readTable).not.toHaveBeenCalled();
  });

  it("contact without the dado in the cadastro: rejection", async () => {
    vi.mocked(abrirAcesso).mockResolvedValue({ ok: true, conexao: WITH_KEY, dialeto: dialect as unknown as Dialeto });
    const { ctx } = ctxOfShift({ phone_number: null, email: "a@b.com" });
    const r = (await crmQueryExternalData.handler(REQUEST, ctx)) as Record<string, unknown>;
    expect(r.erro).toBe("cliente_sem_identificador");
    expect(readTable).not.toHaveBeenCalled();
  });

  it("CONTROLE: fora of the conversation, the consulta continues without filtro of the cliente, configurada or nãthe", async () => {
    vi.mocked(abrirAcesso).mockResolvedValue({ ok: true, conexao: WITH_KEY, dialeto: dialect as unknown as Dialeto });
    await crmQueryExternalData.handler(REQUEST, ctxFake());
    expect(vi.mocked(readTable).mock.calls[0]![0].filtros).toEqual([]);
  });
});

describe("fontes liberadas", () => {
  const ONLY_CUSTOMERS = { schema: "public", tabela: "assinaturas", colunas: null, descricao: "Quem assina" };

  const LIST_EMPTY: ConexaoExterna = { ...CONNECTION, sourceMode: "list", fontes: [] };
  const WITH_SOURCE: ConexaoExterna = { ...CONNECTION, sourceMode: "list", fontes: [ONLY_CUSTOMERS] };

  function withValue(connection: ConexaoExterna) {
    vi.mocked(abrirAcesso).mockResolvedValue({ ok: true, conexao: connection, dialeto: dialect as unknown as Dialeto });
  }

  it("modo list without none fonte: the DUAS tools respondem sem_fontes_liberadas and nem tocam the database", async () => {
    withValue(LIST_EMPTY);
    const d = (await crmDescribeExternalData.handler({}, ctxFake())) as Record<string, unknown>;
    const q = (await crmQueryExternalData.handler({ tabela: "assinaturas", limite: 20 }, ctxFake())) as Record<string, unknown>;
    expect(d.erro).toBe("sem_fontes_liberadas");
    expect(q.erro).toBe("sem_fontes_liberadas");
    expect(String(d.mensagem)).toContain("no table was enabled for the assistant on this connection; ask an administrator to mark what it can read in Data integration.");
    expect(listTables).not.toHaveBeenCalled();
    expect(readTable).not.toHaveBeenCalled();
    expect(motivoDoVazioExterno(d)).toBe("sem_fontes_liberadas");
  });

  it("describe in list returns the descriçãthe of the administrator to the lado of the tabela", async () => {
    withValue(WITH_SOURCE);
    vi.mocked(listTables).mockResolvedValue([{ ...TABLE, descricao: "Quem assina" }]);
    const r = (await crmDescribeExternalData.handler({}, ctxFake())) as { tabelas: Array<{ descricao?: string }> };
    expect(r.tabelas[0]?.descricao).toBe("Quem assina");
  });

  it("describe respeita the teto of bytes of the conexãthe and marca truncado", async () => {
    withValue({ ...CONNECTION, maxResponseBytes: 4_096 });
    const many: TabelaExterna[] = Array.from({ length: 40 }, (_, i) => ({
      ...TABLE,
      nome: `tabela_${i}`,
      colunas: Array.from({ length: 30 }, (_, j) => ({ nome: `campo_${j}`, tipo: "text", nulavel: true, posicao: j + 1 })),
    }));
    vi.mocked(listTables).mockResolvedValue(many);
    const r = (await crmDescribeExternalData.handler({}, ctxFake())) as { tabelas: unknown[]; truncado?: boolean };
    expect(r.truncado).toBe(true);
    expect(r.tabelas.length).toBeGreaterThan(0);
    expect(r.tabelas.length).toBeLessThan(40);
    expect(JSON.stringify(r.tabelas).length).toBeLessThanOrEqual(4_096 + 4_000);
  });

  it("query of tabela that nãthe está in the lista: fonte_nao_liberada (list) — and tabela_nao_encontrada continues in all", async () => {
    withValue(WITH_SOURCE);
    vi.mocked(columnsOfTable).mockResolvedValue(null);
    vi.mocked(listTables).mockResolvedValue([]);
    const atList = (await crmQueryExternalData.handler({ tabela: "wp_users", limite: 20 }, ctxFake())) as Record<string, unknown>;
    expect(atList.erro).toBe("fonte_nao_liberada");
    expect(String(atList.mensagem)).toContain("crm_describe_external_data");
    expect(readTable).not.toHaveBeenCalled();

    withValue(CONNECTION);
    const atAll = (await crmQueryExternalData.handler({ tabela: "wp_users", limite: 20 }, ctxFake())) as Record<string, unknown>;
    expect(atAll.erro).toBe("tabela_nao_encontrada");
  });

  it("FonteNaoLiberadaError vinda of the dialeto vira fonte_nao_liberada, nãthe exceçãthe", async () => {
    withValue(WITH_SOURCE);
    vi.mocked(readTable).mockRejectedValue(new FonteNaoLiberadaError("fonte_nao_liberada"));
    const r = (await crmQueryExternalData.handler(
      { connection_id: "conn-1", schema: "public", tabela: "assinaturas", limite: 20 },
      ctxFake(),
    )) as Record<string, unknown>;
    expect(r.erro).toBe("fonte_nao_liberada");
  });

  it("the lista esconde the coluna of the cliente (#2280): the consulta in the conversation FECHA, NEVER lê without the filtro", async () => {
    withValue({ ...WITH_SOURCE, chaveDoCliente: { coluna: "telefone", tipo: "phone" } });
    // O dialeto só devolve as colunas liberadas: `telefone` ficou de fora da lista.
    vi.mocked(columnsOfTable).mockResolvedValue(new Set(["id", "status"]));
    const chain = {
      select: () => chain,
      eq: () => chain,
      order: async () => ({ data: [{ id: "conn-1", label: "Outro CRM" }], error: null }),
      maybeSingle: async () => ({ data: { phone_number: "+5511999998888", email: null }, error: null }),
    };
    const ctx = { ...ctxFake(), contatoDoTurno: "contato-1", supabase: { from: () => chain } } as unknown as McpContext;
    const r = (await crmQueryExternalData.handler(
      { connection_id: "conn-1", schema: "public", tabela: "assinaturas", limite: 20 },
      ctx,
    )) as Record<string, unknown>;
    expect(r.erro).toBe("tabela_sem_identificador_do_cliente");
    expect(readTable).not.toHaveBeenCalled();
  });

  it("LeituraInvalidaError by coluna escondida continues virando pedido_invalido", async () => {
    withValue(WITH_SOURCE);
    vi.mocked(readTable).mockRejectedValue(new LeituraInvalidaError("coluna_inexistente:cpf"));
    const r = (await crmQueryExternalData.handler(
      {
        connection_id: "conn-1",
        schema: "public",
        tabela: "assinaturas",
        filtros: [{ coluna: "cpf", operador: "eq", valor: "1" }],
        limite: 20,
      },
      ctxFake(),
    )) as Record<string, unknown>;
    expect(r.erro).toBe("pedido_invalido");
  });
});
