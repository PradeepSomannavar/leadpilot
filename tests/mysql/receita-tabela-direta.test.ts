import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { obterPoolMysql } from "@/lib/external-db/dialetos/mysql/conexao";
import { RECEITA_TABELA_DIRETA } from "@/lib/external-db/receitas/tabela-direta";

import { apagarBanco, conectarComoRoot, conexaoDe, novoBanco, registrar } from "./ajudante";
import type { Root } from "./ajudante";

let root: Root;
let database: string;

async function createTables(root: Root, database: string): Promise<void> {
  const q = (sql: string) => root.query(sql);
  await q(`
    create table \`${database}\`.\`wp_jet_cct_imovel\` (
      _ID bigint unsigned not null auto_increment,
      cct_status varchar(20) not null default 'publish',
      situacao text,
      titulo text not null,
      preco bigint default null,
      quartos bigint default null,
      bairro text,
      cidade text,
      area bigint default null,
      imagem bigint default null,
      cct_author_id bigint default null,
      cct_created datetime default null,
      cct_modified datetime default null,
      primary key (_ID)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_520_ci;
  `);

  await q(`
    create table \`${database}\`.\`carros\` (
      id bigint unsigned not null auto_increment,
      modelo text not null,
      ano bigint default null,
      km bigint default null,
      preco text,
      cambio text,
      situacao text,
      primary key (id)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_520_ci;
  `);
}

async function seeds(root: Root, database: string): Promise<void> {
  const q = (sql: string, params: unknown[] = []) => root.query(sql, params);


  await q(
    `insert into \`${database}\`.\`wp_jet_cct_imovel\`
      (cct_status, titulo, preco, quartos, bairro, cidade, area, situacao)
    values (?, ?, ?, ?, ?, ?, ?, ?)`,
    ["publish", "Casa Centro Sorocaba", 350000, 3, "Centro", "Sorocaba", 120, "disponivel"],
  );
  await q(
    `insert into \`${database}\`.\`wp_jet_cct_imovel\`
      (cct_status, titulo, preco, quartos, bairro, cidade, area, situacao)
    values (?, ?, ?, ?, ?, ?, ?, ?)`,
    ["publish", "Apartamento Campolim", 650000, 2, "Campolim", "Sorocaba", 65, "vendido"],
  );
  await q(
    `insert into \`${database}\`.\`wp_jet_cct_imovel\`
      (cct_status, titulo, preco, quartos, bairro, cidade, area, situacao)
    values (?, ?, ?, ?, ?, ?, ?, ?)`,
    ["draft", "Rascunho Invisível", 200000, 1, "Centro", "Votorantim", 40, "disponivel"],
  );

  await q(
    `insert into \`${database}\`.\`carros\` (id, modelo, ano, km, preco, cambio, situacao)
    values (?, ?, ?, ?, ?, ?, ?)`,
    [1, "Fiat Uno 2020", 2020, 80000, "R$ 45.000,00", "manual", "disponivel"],
  );
  await q(
    `insert into \`${database}\`.\`carros\` (id, modelo, ano, km, preco, cambio, situacao)
    values (?, ?, ?, ?, ?, ?, ?)`,
    [2, "Toyota Corolla 2023", 2023, 10000, "R$ 120.000,00", "automatico", "vendido"],
  );
}

const FIXED_CCT = {
  tabela: "wp_jet_cct_imovel",
  coluna_id: "_ID",
  coluna_titulo: "titulo",
  campos: [
    { chave: "preco", rotulo: "Price", coluna: "preco", tipo: "preco", filtro: "maximo" },
    { chave: "quartos", rotulo: "Bedrooms", coluna: "quartos", tipo: "numero", filtro: "minimo" },
    { chave: "bairro", rotulo: "Neighborhood", coluna: "bairro", tipo: "texto", filtro: "contem" },
    { chave: "cidade", rotulo: "City", coluna: "cidade", tipo: "texto", filtro: "contem" },
  ],
  so_mostrar_quando: { coluna: "cct_status", valor: "publish" },
  esconder_quando: { coluna: "situacao", valores: ["vendido", "alugado"] },
};

const FIXED_CARROS = {
  tabela: "carros",
  coluna_id: "id",
  coluna_titulo: "modelo",
  campos: [
    { chave: "ano", rotulo: "Ano", coluna: "ano", tipo: "numero", filtro: "minimo" },
    { chave: "preco", rotulo: "Price", coluna: "preco", tipo: "preco", filtro: "maximo" },
    { chave: "cambio", rotulo: "Câmbio", coluna: "cambio", tipo: "texto", filtro: "contem" },
  ],
  esconder_quando: { coluna: "situacao", valores: ["vendido"] },
};


async function query(
  fixed: Record<string, unknown>,
  search: Record<string, unknown>,
  limit = 5,
): Promise<Record<string, unknown>[]> {
  const pool = obterPoolMysql(conexaoDe(database, { sslMode: "disable" }));
  const { sql, valores: values } = RECEITA_TABELA_DIRETA.montar(fixed, search, limit);
  const connection = await pool.getConnection();
  try {
    await connection.query("START TRANSACTION READ ONLY");
    await connection.query("SET SESSION max_execution_time = 10000");
    await connection.query("SET SESSION lock_wait_timeout = 5");
    const [rows] = await connection.execute(
      sql,
      values.map((v: unknown) => (v === undefined ? null : v)),
    );
    await connection.query("COMMIT");
    return rows as Record<string, unknown>[];
  } finally {
    connection.release();
  }
}

const titles = (rows: Record<string, unknown>[]) =>
  rows.map((l) => String(l.titulo ?? l.modelo ?? ""));

describe("direct-table recipe against real MySQL 8", () => {
  beforeAll(async () => {
    root = await conectarComoRoot();
    database = await novoBanco(root, "tabela-direta");
    await createTables(root, database);
    await seeds(root, database);
  });

  afterAll(async () => {
    await apagarBanco(root, database);
    await root.end().catch(() => undefined);
  });

  it("only published: draft never appears, even without filter", async () => {
    const rows = await query(FIXED_CCT, {}, 20);
    registrar(
      "C1-tabela-direta-sso-publicados",
      `sem filtro → ${titles(rows).join(", ")}`,
    );
    expect(titles(rows)).toContain("Casa Centro Sorocaba");

    expect(titles(rows)).not.toContain("Rascunho Invisível");
  });

  it("hide: sold never appears, even if published", async () => {
    const rows = await query(FIXED_CCT, {}, 20);
    expect(titles(rows)).not.toContain("Apartamento Campolim");
  });

  it("hide: item WITHOUT status (NULL) continues to appear", async () => {


    await root.query(
      `insert into \`${database}\`.\`wp_jet_cct_imovel\`
        (cct_status, titulo, preco, quartos, bairro, cidade, area, situacao)
      values (?, ?, ?, ?, ?, ?, ?, ?)`,
      ["publish", "Sala Sem Situação", 150000, 1, "Centro", "Sorocaba", 30, null],
    );
    try {
      const rows = await query(FIXED_CCT, {}, 20);
      expect(titles(rows)).toContain("Sala Sem Situação");
      expect(titles(rows)).not.toContain("Apartamento Campolim");
    } finally {
      await root.query(
        `delete from \`${database}\`.\`wp_jet_cct_imovel\` where titulo = ?`,
        ["Sala Sem Situação"],
      );
    }
  });

  it("maximum price filter: text price is converted and compares as number", async () => {
    const baratos = await query(FIXED_CCT, { filtros: { preco: 400000 } }, 20);
    expect(titles(baratos)).toContain("Casa Centro Sorocaba");
    expect(titles(baratos)).not.toContain("Apartamento Campolim");
  });

  it("neighborhood filter by contains: finds the property in the neighborhood", async () => {
    const centro = await query(FIXED_CCT, { filtros: { bairro: "centro" } }, 20);
    expect(titles(centro)).toContain("Casa Centro Sorocaba");
    expect(titles(centro)).not.toContain("Apartamento Campolim");
  });

  it("EVERY mapped column comes out on the line (neighborhood, city, rooms)", async () => {
    const rows = await query(FIXED_CCT, {}, 20);
    const home = rows.find((l) => l.titulo === "Casa Centro Sorocaba");
    expect(home).toBeDefined();
    expect(String(home!.bairro)).toBe("Centro");
    expect(String(home!.cidade)).toBe("Sorocaba");
    expect(Number(home!.quartos)).toBe(3);
    expect(Number(home!.preco)).toBe(350000);
  });

  it("another niche (cars): same recipe, different table", async () => {
    const rows = await query(FIXED_CARROS, {}, 20);
    registrar(
      "C1-tabela-direta-carros",
      `carros sem filtro → ${titles(rows).join(", ")}`,
    );
    expect(titles(rows)).toContain("Fiat Uno 2020");

    expect(titles(rows)).not.toContain("Toyota Corolla 2023");
  });

  it("gearbox filter contained in the car", async () => {
    const manual = await query(
      FIXED_CARROS,
      { filtros: { cambio: "manual" } },
      20,
    );
    expect(titles(manual)).toEqual(["Fiat Uno 2020"]);
  });

  it("minimum year filter in the car", async () => {
    const newValue = await query(FIXED_CARROS, { filtros: { ano: 2021 } }, 20);
    expect(titles(newValue)).not.toContain("Fiat Uno 2020");
    expect(titles(newValue)).not.toContain("Toyota Corolla 2023");
  });

  it("without just-showing, without hiding and without filtering it does not emit WHERE and brings everything", async () => {
    const fixedWithoutRules = {
      tabela: "wp_jet_cct_imovel",
      coluna_id: "_ID",
      coluna_titulo: "titulo",
      campos: [
        { chave: "bairro", rotulo: "Neighborhood", coluna: "bairro", tipo: "texto", filtro: "nenhum" },
      ],
    };
    const rows = await query(fixedWithoutRules, {}, 20);

    expect(titles(rows)).toContain("Rascunho Invisível");
    expect(titles(rows).length).toBe(3);
  });

  it("equal filter: neighborhood exactly Centro", async () => {
    const fixedWithIgual = {
      ...FIXED_CCT,
      campos: [
        { chave: "bairro", rotulo: "Neighborhood", coluna: "bairro", tipo: "texto", filtro: "igual" },
      ],
      so_mostrar_quando: undefined,
      esconder_quando: undefined,
    };
    const rows = await query(fixedWithIgual, { filtros: { bairro: "Centro" } }, 20);
    expect(titles(rows)).toContain("Casa Centro Sorocaba");
    expect(titles(rows)).toContain("Rascunho Invisível");
    expect(titles(rows)).not.toContain("Apartamento Campolim");
  });

  it("LIKE escapes wildcards: 100% does not match everything", async () => {
    const fixedWithContem = {
      ...FIXED_CCT,
      campos: [
        { chave: "bairro", rotulo: "Neighborhood", coluna: "bairro", tipo: "texto", filtro: "contem" },
      ],
      so_mostrar_quando: undefined,
      esconder_quando: undefined,
    };
    const rows = await query(fixedWithContem, { filtros: { bairro: "100%" } }, 20);

    expect(titles(rows)).toEqual([]);
  });
});
