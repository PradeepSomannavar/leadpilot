import type pg from "pg";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./introspeccao", () => ({ listarTabelas: vi.fn(), descreverTabela: vi.fn() }));
vi.mock("./leitura", async () => {
  const real = (await vi.importActual("./leitura")) as Record<string, unknown>;
  return { ...real, lerTabela: vi.fn() };
});

import { criarDialetoDeLeitura, criarDialetoPostgres, FonteNaoLiberadaError } from "./dialeto";
import type { Fonte, RegraDeFontes } from "./fontes";
import { descreverTabela, listarTabelas } from "./introspeccao";
import { LeituraInvalidaError, lerTabela, montarConsulta } from "./leitura";
import type { PedidoDeLeitura, TabelaExterna } from "./types";

const POOL = {} as pg.Pool;

const CUSTOMERS: TabelaExterna = {
  schema: "public",
  nome: "clientes",
  tipo: "tabela",
  colunas: [
    { nome: "id", tipo: "uuid", nulavel: false, posicao: 1 },
    { nome: "nome", tipo: "text", nulavel: true, posicao: 2 },
    { nome: "cpf", tipo: "text", nulavel: true, posicao: 3 },
  ],
  chavePrimaria: ["id"],
  estimativaLinhas: 10,
};
const WP_USERS: TabelaExterna = { ...CUSTOMERS, nome: "wp_users", colunas: [{ nome: "user_pass", tipo: "text", nulavel: true, posicao: 1 }] };

const source = (table: string, columns: string[] | null = null): Fonte => ({ schema: "public", tabela: table, colunas: columns, descricao: "" });
const list = (...sources: Fonte[]): RegraDeFontes => ({ modo: "list", fontes: sources });
const EVERYTHING: RegraDeFontes = { modo: "all", fontes: [] };

const request = (over: Partial<PedidoDeLeitura> = {}): PedidoDeLeitura => ({
  schema: "public",
  tabela: "clientes",
  colunas: [],
  filtros: [],
  limite: 20,
  offset: 0,
  ...over,
});

beforeEach(() => {
  vi.mocked(listarTabelas).mockReset().mockResolvedValue([CUSTOMERS, WP_USERS]);
  vi.mocked(descreverTabela).mockReset().mockImplementation(async (_p, _s, tableLocal) => (tableLocal === "clientes" ? CUSTOMERS : tableLocal === "wp_users" ? WP_USERS : null));
  vi.mocked(lerTabela).mockReset().mockResolvedValue({ colunas: ["id"], linhas: [], limite: 20, offset: 0 });
});

describe("PostgreSQL dialect with allowed sources", () => {
  it("listarTabelas returns allowed sources; catalogoCompleto ignores lists for administrators", async () => {
    const d = criarDialetoPostgres(POOL, list(source("clientes")));
    expect((await d.listarTabelas()).map((t) => t.nome)).toEqual(["clientes"]);
    expect((await d.catalogoCompleto()).map((t) => t.nome)).toEqual(["clientes", "wp_users"]);
  });

  it("unlisted tables return null columns without querying the source", async () => {
    const d = criarDialetoPostgres(POOL, list(source("clientes")));
    expect(await d.colunasDaTabela("public", "wp_users")).toBeNull();
    expect(descreverTabela).not.toHaveBeenCalled();
  });

  it("restricted columns return only allowed columns", async () => {
    const d = criarDialetoPostgres(POOL, list(source("clientes", ["nome"])));
    expect(await d.colunasDaTabela("public", "clientes")).toEqual(new Set(["nome"]));
  });

  it("all mode retains existing behavior: every column and table", async () => {
    const d = criarDialetoPostgres(POOL, EVERYTHING);
    expect(await d.colunasDaTabela("public", "wp_users")).toEqual(new Set(["user_pass"]));
  });

  it("rejects filtering and sorting on HIDDEN columns using the real builder", async () => {
    const d = criarDialetoPostgres(POOL, list(source("clientes", ["id", "nome"])));
    const allowed = (await d.colunasDaTabela("public", "clientes"))!;
    expect(() =>
      montarConsulta(request({ filtros: [{ coluna: "cpf", operador: "eq", valor: "123" }] }), allowed),
    ).toThrow(LeituraInvalidaError);
    expect(() => montarConsulta(request({ ordem: { coluna: "cpf" } }), allowed)).toThrow(LeituraInvalidaError);
    expect(() => montarConsulta(request({ colunas: ["cpf"] }), allowed)).toThrow(LeituraInvalidaError);
  });

  describe("lerTabela", () => {
    it("list mode expands empty projection into EXPLICIT allowed columns, never *", async () => {
      const d = criarDialetoPostgres(POOL, list(source("clientes", ["id", "nome"])));
      const allowedLocal = (await d.colunasDaTabela("public", "clientes"))!;
      await d.lerTabela(request({ colunas: [] }), allowedLocal, { limiteMax: 50 });
      const call = vi.mocked(lerTabela).mock.calls[0]!;
      expect(call[1].colunas).toEqual(["id", "nome"]);
      expect(call[3]).toEqual({ limiteMax: 50 });
    });

    it("all mode retains empty projection as before", async () => {
      const d = criarDialetoPostgres(POOL, EVERYTHING);
      const allowedLocal2 = (await d.colunasDaTabela("public", "clientes"))!;
      await d.lerTabela(request({ colunas: [] }), allowedLocal2);
      expect(vi.mocked(lerTabela).mock.calls[0]![1].colunas).toEqual([]);
    });

    it("unlisted tables raise FonteNaoLiberadaError without touching source database", async () => {
      const d = criarDialetoPostgres(POOL, list(source("clientes")));
      await expect(d.lerTabela(request({ tabela: "wp_users" }), new Set(["user_pass"]))).rejects.toBeInstanceOf(FonteNaoLiberadaError);
      expect(lerTabela).not.toHaveBeenCalled();
    });

    it("sources without visible columns reject instead of becoming *", async () => {
      const d = criarDialetoPostgres(POOL, list(source("clientes", ["coluna_que_sumiu"])));
      await expect(d.lerTabela(request(), new Set())).rejects.toBeInstanceOf(FonteNaoLiberadaError);
      expect(lerTabela).not.toHaveBeenCalled();
    });
  });
});

describe("criarDialetoDeLeitura across engines", () => {
  function operations() {
    return {
      listarTabelas: vi.fn(async () => [CUSTOMERS, WP_USERS]),
      descreverTabela: vi.fn(async (_schema: string, tableLocal2: string) =>
        tableLocal2 === "clientes" ? CUSTOMERS : tableLocal2 === "wp_users" ? WP_USERS : null,
      ),
      lerTabela: vi.fn(async (_request: PedidoDeLeitura, ..._rest: unknown[]) => ({ colunas: ["id"], linhas: [], limite: 20, offset: 0 })),
      schemaDasReceitas: vi.fn(() => "public"),
      executarReceita: vi.fn(async () => ({ colunas: ["id"], linhas: [], limite: 20, offset: 0, truncado: false })),
    };
  }

  it("list mode: unselected sources return null columns without descreverTabela", async () => {
    const op = operations();
    const d = criarDialetoDeLeitura(op, list(source("clientes")));
    await expect(d.colunasDaTabela("public", "wp_users")).resolves.toBeNull();
    expect(op.descreverTabela).not.toHaveBeenCalled();
  });

  it("list mode expands empty lerTabela projection into explicit columns, never *", async () => {
    const op = operations();
    const d = criarDialetoDeLeitura(op, list(source("clientes", ["id", "nome"])));
    const allowedLocal3 = (await d.colunasDaTabela("public", "clientes"))!;
    await d.lerTabela(request({ colunas: [] }), allowedLocal3);
    expect(op.lerTabela).toHaveBeenCalledTimes(1);
    expect(op.lerTabela.mock.calls[0]![0].colunas).toEqual(["id", "nome"]);
  });

  it("all mode forwards original requests directly to op.lerTabela", async () => {
    const op = operations();
    const d = criarDialetoDeLeitura(op, EVERYTHING);
    const p = request({ colunas: [] });
    await d.lerTabela(p, new Set());
    expect(op.lerTabela).toHaveBeenCalledTimes(1);
    expect(op.lerTabela.mock.calls[0]![0]).toEqual(p);
  });

  it("recipes using unallowed tables raise FonteNaoLiberadaError without touching engine", async () => {
    const op = operations();
    const d = criarDialetoDeLeitura(op, list(source("clientes")));
    await expect(
      d.executarReceita(
        { sql: "select * from wp_users", valores: [], tabelas: ["wp_users"], colunasPorTabela: {} },
        { limiteMax: 5 },
      ),
    ).rejects.toBeInstanceOf(FonteNaoLiberadaError);
    expect(op.executarReceita).not.toHaveBeenCalled();
  });

  describe("executarReceita — source rules J1, J2, J3", () => {
    const queryValid = {
      sql: "select ID, post_title from `wp_posts` where post_type = ?",
      valores: ["product"],
      tabelas: ["wp_posts"],
      colunasPorTabela: { "wp_posts": ["ID", "post_title"] },
    };

    it("J1(a) list mode with selected source in correct schema calls engine", async () => {
      const op = operations();
      const d = criarDialetoDeLeitura(op, list(source("clientes")));


      await d.executarReceita(
        {
          ...queryValid,
          sql: "select id from `clientes` where id = ?",
          tabelas: ["clientes"],
          colunasPorTabela: { clientes: ["id"] },
        },
        { limiteMax: 5 },
      );
      expect(op.executarReceita).toHaveBeenCalledTimes(1);
    });

    it("J1(b) unselected recipe table yields fonte_nao_liberada without engine access", async () => {
      const op = operations();
      const d = criarDialetoDeLeitura(op, list(source("clientes")));
      await expect(
        d.executarReceita(queryValid, { limiteMax: 5 }),
      ).rejects.toBeInstanceOf(FonteNaoLiberadaError);
      expect(op.executarReceita).not.toHaveBeenCalled();
    });

    it("J1(c) source selected in ANOTHER schema yields fonte_nao_liberada", async () => {
      const op = operations();
      const d = criarDialetoDeLeitura(op, list({ schema: "outro_schema", tabela: "clientes", colunas: null, descricao: "" }));


      await expect(
        d.executarReceita(
          {
            sql: "select id from `clientes` where id = ?",
            valores: [1],
            tabelas: ["clientes"],
            colunasPorTabela: { clientes: ["id"] },
          },
          { limiteMax: 5 },
        ),
      ).rejects.toBeInstanceOf(FonteNaoLiberadaError);
      expect(op.executarReceita).not.toHaveBeenCalled();
    });

    it("J2 unallowed recipe columns yield sem_colunas_liberadas", async () => {

      const op = operations();
      vi.mocked(op.descreverTabela).mockResolvedValueOnce(CUSTOMERS);
      const d = criarDialetoDeLeitura(
        op,
        list(source("clientes", ["ID", "post_title"])),
      );
      await expect(
        d.executarReceita(
          {
            sql: "select id from `clientes` where id = ?",
            valores: [1],
            tabelas: ["clientes"],
            colunasPorTabela: { clientes: ["ID", "post_title", "post_status"] },
          },
          { limiteMax: 5 },
        ),
      ).rejects.toBeInstanceOf(FonteNaoLiberadaError);
      expect(op.executarReceita).not.toHaveBeenCalled();
    });

    it("J3 INSERT queries fail validation and NEVER call engine", async () => {
      const op = operations();
      const d = criarDialetoDeLeitura(op, EVERYTHING);
      await expect(
        d.executarReceita(
          { sql: "insert into wp_posts (post_title) values ('x')", valores: [], tabelas: ["wp_posts"], colunasPorTabela: {} },
          { limiteMax: 5 },
        ),
      ).rejects.toBeInstanceOf(LeituraInvalidaError);
      expect(op.executarReceita).not.toHaveBeenCalled();
    });

    it("J3 tables outside recipe allowlist fail validation without engine access", async () => {
      const op = operations();
      const d = criarDialetoDeLeitura(op, EVERYTHING);
      await expect(
        d.executarReceita(
          {
            sql: "select * from wp_posts where id = ?",
            valores: [1],
            tabelas: ["tabela_inexistente"],
            colunasPorTabela: {},
          },
          { limiteMax: 5 },
        ),
      ).rejects.toBeInstanceOf(LeituraInvalidaError);
      expect(op.executarReceita).not.toHaveBeenCalled();
    });
  });
});
