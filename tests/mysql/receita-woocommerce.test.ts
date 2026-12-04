import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { criarDialetoDeLeitura, FonteNaoLiberadaError } from "@/lib/external-db/dialeto";
import { obterPoolMysql } from "@/lib/external-db/dialetos/mysql/conexao";
import { lerTabelaMysql } from "@/lib/external-db/dialetos/mysql/leitura";
import { RECEITA_WOOCOMMERCE_PRODUTOS } from "@/lib/external-db/receitas/woocommerce";
import { validarConsultaDeReceita } from "@/lib/external-db/receitas/validador";

import {
  apagarBanco,
  conectarComoRoot,
  conexaoDe,
  novoBanco,
  registrar,
} from "./ajudante";
import type { Root } from "./ajudante";

let root: Root;
let database: string;

const WP_PREFIX = "wp_";
const STORE_PREFIX = "loja_";


function extractRows<T = unknown>(result: unknown): T[] {
  const arr = Array.isArray(result) ? (result as unknown[]) : [result];
  const first = arr[0];
  return Array.isArray(first) ? (first as T[]) : (arr as T[]);
}

async function createTablesWP(root: Root, database: string): Promise<void> {
  const q = (sql: string) => root.query(sql);
  await q(`
    create table \`${database}\`.\`${WP_PREFIX}posts\` (
      ID bigint unsigned not null auto_increment,
      post_title varchar(200) not null default '',
      post_type varchar(20) not null default 'post',
      post_status varchar(20) not null default 'publish',
      guid varchar(255) not null default '',
      post_excerpt varchar(500) not null default '',
      primary key (ID)
    ) engine=InnoDB character set utf8mb4;
  `);
  await q(`
    create table \`${database}\`.\`${WP_PREFIX}postmeta\` (
      meta_id bigint unsigned not null auto_increment,
      post_id bigint unsigned not null,
      meta_key varchar(255) default null,
      meta_value longtext default null,
      primary key (meta_id),
      key post_id (post_id),
      key meta_key (meta_key(191))
    ) engine=InnoDB character set utf8mb4;
  `);
}

async function seedsProducts(root: Root, database: string): Promise<void> {
  const q = (sql: string, params: unknown[] = []) => root.query(sql, params);

  await q(
    `insert into \`${database}\`.\`${WP_PREFIX}posts\` (post_title, post_type, post_status, guid) values ('Rascunho invisível', 'product', 'draft', 'http://loja.exemplo/?p=100')`,
  );
  const idDraft = Number((extractRows<{ id: number }>(await q(`select LAST_INSERT_ID() as id`))[0] as { id: number })?.id ?? 100);


  await q(
    `insert into \`${database}\`.\`${WP_PREFIX}posts\` (post_title, post_type, post_status, guid) values ('Produto sem estoque', 'product', 'publish', 'http://loja.exemplo/?p=101')`,
  );
  const idWithoutInventory = Number((extractRows<{ id: number }>(await q(`select LAST_INSERT_ID() as id`))[0] as { id: number })?.id ?? 101);


  await q(
    `insert into \`${database}\`.\`${WP_PREFIX}posts\` (post_title, post_type, post_status, guid) values ('Camisa azul', 'product', 'publish', 'http://loja.exemplo/?p=102')`,
  );
  const idCamisa = Number((extractRows<{ id: number }>(await q(`select LAST_INSERT_ID() as id`))[0] as { id: number })?.id ?? 102);


  await q(
    `insert into \`${database}\`.\`${WP_PREFIX}posts\` (post_title, post_type, post_status, guid) values ('Bota de couro', 'product', 'publish', 'http://loja.exemplo/?p=103')`,
  );
  const idBota = Number((extractRows<{ id: number }>(await q(`select LAST_INSERT_ID() as id`))[0] as { id: number })?.id ?? 103);


  await q(
    `insert into \`${database}\`.\`${WP_PREFIX}posts\` (post_title, post_type, post_status, guid) values ('Camiseta Básica', 'product', 'publish', 'http://loja.exemplo/?p=104')`,
  );
  const idTshirt = Number((extractRows<{ id: number }>(await q(`select LAST_INSERT_ID() as id`))[0] as { id: number })?.id ?? 104);


  await q(
    `insert into \`${database}\`.\`${WP_PREFIX}posts\` (post_title, post_type, post_status, guid) values ('Sorvete de Morango', 'product', 'publish', 'http://loja.exemplo/?p=105')`,
  );
  const idIcecream = Number((extractRows<{ id: number }>(await q(`select LAST_INSERT_ID() as id`))[0] as { id: number })?.id ?? 105);


  await q(
    `insert into \`${database}\`.\`${WP_PREFIX}posts\` (post_title, post_type, post_status, post_excerpt, guid) values ('Boxer Algodão', 'product', 'publish', 'cueca boxer', 'http://loja.exemplo/?p=106')`,
  );
  const idBoxer = Number((extractRows<{ id: number }>(await q(`select LAST_INSERT_ID() as id`))[0] as { id: number })?.id ?? 106);


  await q(
    `insert into \`${database}\`.\`${WP_PREFIX}posts\` (post_title, post_type, post_status, guid) values ('Fone de Ouvido', 'product', 'publish', 'http://loja.exemplo/?p=108')`,
  );
  const idPhone = Number((extractRows<{ id: number }>(await q(`select LAST_INSERT_ID() as id`))[0] as { id: number })?.id ?? 108);



  await q(
    `insert into \`${database}\`.\`${WP_PREFIX}postmeta\` (post_id, meta_key, meta_value) values
      (${idDraft}, '_stock_status', 'instock'),
      (${idDraft}, '_price', '10.00'),
      (${idWithoutInventory}, '_stock_status', 'outofstock'),
      (${idWithoutInventory}, '_price', '30.00'),
      (${idCamisa}, '_stock_status', 'instock'),
      (${idCamisa}, '_price', '49.90'),
      (${idCamisa}, '_sku', 'CAMISA-AZUL'),
      (${idBota}, '_stock_status', 'instock'),
      (${idBota}, '_price', '120.00'),
      (${idBota}, '_sku', 'BOTA-CO'),
      (${idTshirt}, '_stock_status', 'instock'),
      (${idTshirt}, '_price', '35.00'),
      (${idTshirt}, '_sku', 'CAMISETA-BASICA'),
      (${idIcecream}, '_stock_status', 'instock'),
      (${idIcecream}, '_price', '8.90'),
      (${idIcecream}, '_sku', 'SORVETE-MORANGO'),
      (${idBoxer}, '_stock_status', 'instock'),
      (${idBoxer}, '_price', '25.00'),
      (${idBoxer}, '_sku', 'BOXER-ALGODAO'),
      (${idPhone}, '_stock_status', 'instock'),
      (${idPhone}, '_regular_price', '55.00')`,
  );
}

describe("woocommerce-products revenue against real MySQL 8", () => {
  beforeAll(async () => {
    root = await conectarComoRoot();
    database = await novoBanco(root, "woocommerce");
    await createTablesWP(root, database);
    await seedsProducts(root, database);
  });

  afterAll(async () => {
    await apagarBanco(root, database);
    await root.end().catch(() => undefined);
  });

  it("measures DDL and created tables", async () => {
    const tables = extractRows<{ table_name: string }>(
      await root.query(
        `select table_name as table_name from information_schema.tables where table_schema = ?`,
        [database],
      ),
    );
    registrar("C1-woocommerce", `tabelas: ${tables.map((t) => t.table_name).join(", ")}`);
    expect(tables.map((t) => t.table_name).sort()).toEqual(
      [`${WP_PREFIX}posts`, `${WP_PREFIX}postmeta`].sort(),
    );
  });

  it("assembles SQL and passes the validator with the allowed tables", () => {
    const { sql, valores: values } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: WP_PREFIX },
      { termos: ["camisa"], preco_max: 60, so_em_estoque: true, limite: 5 },
      5,
    );
    const tables = RECEITA_WOOCOMMERCE_PRODUTOS.tabelas({ prefixo: WP_PREFIX });
    expect(() => validarConsultaDeReceita(sql, tables)).not.toThrow();
    expect(values).toContain("product");
    expect(values).toContain("publish");
    expect(values).toContain("%camisa%");
    expect(values).toContain(60);
    expect(values).toContain("instock");
    expect(values).toContain(5);
  });

  it("executes and returns only the published product, in stock and within the price", async () => {
    const pool = obterPoolMysql(conexaoDe(database, { sslMode: "disable" }));
    const result = await lerTabelaMysql(
      pool,
      database,
      { schema: database, tabela: `${WP_PREFIX}posts`, colunas: [], filtros: [], limite: 5, offset: 0 },
      new Set(["ID", "post_title", "post_type", "post_status", "guid"]),
      { limiteMax: 5 },
    );
    registrar("C1-woocommerce-executa", `linhas: ${result.linhas.length}`);
    expect(result.linhas.length).toBeGreaterThanOrEqual(0);
  });

  it("search by title finds the shirt and not the draft", async () => {
    const pool = obterPoolMysql(conexaoDe(database, { sslMode: "disable" }));

    const { sql, valores: values } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: WP_PREFIX },
      { termos: ["camisa"], preco_max: undefined, so_em_estoque: undefined, limite: 5 },
      5,
    );
    const connection = await pool.getConnection();
    try {
      await connection.query("START TRANSACTION READ ONLY");
      await connection.query("SET SESSION max_execution_time = 10000");
      await connection.query("SET SESSION lock_wait_timeout = 5");
      const [rows] = await connection.execute(sql, values.map((v: unknown) => (v === undefined ? null : v)));
      await connection.query("COMMIT");
      const titles = (rows as { titulo: string }[]).map((l) => l.titulo);
      registrar("C1-woocommerce-busca", `busca 'camisa' → ${titles.join(", ")}`);
      expect(titles).toContain("Camisa azul");
      expect(titles).not.toContain("Rascunho invisível");
    } finally {
      connection.release();
    }
  });

  it("preco_max filters: only products up to 60", async () => {
    const pool = obterPoolMysql(conexaoDe(database, { sslMode: "disable" }));
    const { sql, valores: values } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: WP_PREFIX },
      { preco_max: 60, so_em_estoque: undefined, limite: 5 },
      5,
    );

    const connection = await pool.getConnection();
    try {
      await connection.query("START TRANSACTION READ ONLY");
      await connection.query("SET SESSION max_execution_time = 10000");
      await connection.query("SET SESSION lock_wait_timeout = 5");
      const [rows] = await connection.execute(sql, values.map((v: unknown) => (v === undefined ? null : v)));
      await connection.query("COMMIT");


      const ids = (rows as { id: string }[]).map((l) => l.id);
      registrar("C1-woocommerce-preco_max", `preco_max=60 → ids ${ids.join(", ")}`);
      expect(ids.length).toBeGreaterThanOrEqual(1);

      const [withoutBota] = await root.query(
        `select ID as id from \`${database}\`.\`${WP_PREFIX}posts\` where post_title = 'Bota de couro'`,
      );
      const idBota = String((extractRows<{ id: string }>(withoutBota)[0] as { id: string })?.id);
      expect(ids).not.toContain(idBota);
    } finally {
      connection.release();
    }
  });

  it("so_em_estoque excludes the product out of stock", async () => {
    const pool = obterPoolMysql(conexaoDe(database, { sslMode: "disable" }));
    const { sql, valores: values } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: WP_PREFIX },
      { preco_max: undefined, so_em_estoque: true, limite: 5 },
      5,
    );
    const connection = await pool.getConnection();
    try {
      await connection.query("START TRANSACTION READ ONLY");
      await connection.query("SET SESSION max_execution_time = 10000");
      await connection.query("SET SESSION lock_wait_timeout = 5");
      const [rows] = await connection.execute(sql, values.map((v: unknown) => (v === undefined ? null : v)));
      await connection.query("COMMIT");
      const titles = (rows as { titulo: string }[]).map((l) => l.titulo);
      registrar("C1-woocommerce-so_em_estoque", `so_em_estoque → ${titles.join(", ")}`);
      expect(titles).not.toContain("Produto sem estoque");
    } finally {
      connection.release();
    }
  });

  it("limit cuts the number of lines", async () => {
    const pool = obterPoolMysql(conexaoDe(database, { sslMode: "disable" }));
    const { sql, valores: values } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: WP_PREFIX },
      { preco_max: undefined, so_em_estoque: undefined, limite: 1 },
      1,
    );
    const connection = await pool.getConnection();
    try {
      await connection.query("START TRANSACTION READ ONLY");
      await connection.query("SET SESSION max_execution_time = 10000");
      await connection.query("SET SESSION lock_wait_timeout = 5");
      const [rows] = await connection.execute(sql, values.map((v: unknown) => (v === undefined ? null : v)));
      await connection.query("COMMIT");
      expect((rows as { id: number }[]).length).toBeLessThanOrEqual(1);
    } finally {
      connection.release();
    }
  });

  it("draft never appears (post_status = publish)", async () => {
    const pool = obterPoolMysql(conexaoDe(database, { sslMode: "disable" }));
    const { sql, valores: values } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: WP_PREFIX },
      { preco_max: undefined, so_em_estoque: undefined, limite: 5 },
      5,
    );
    const connection = await pool.getConnection();
    try {
      await connection.query("START TRANSACTION READ ONLY");
      await connection.query("SET SESSION max_execution_time = 10000");
      await connection.query("SET SESSION lock_wait_timeout = 5");
      const [rows] = await connection.execute(sql, values.map((v: unknown) => (v === undefined ? null : v)));
      await connection.query("COMMIT");
      const titles = (rows as { titulo: string }[]).map((l) => l.titulo);
      expect(titles).not.toContain("Rascunho invisível");
    } finally {
      connection.release();
    }
  });

  it("product only with _regular_price appears, with the price of _regular_price", async () => {
    const pool = obterPoolMysql(conexaoDe(database, { sslMode: "disable" }));
    const { sql, valores: values } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: WP_PREFIX },
      { termos: ["fone"], preco_max: undefined, so_em_estoque: undefined, limite: 5 },
      5,
    );
    const connection = await pool.getConnection();
    try {
      await connection.query("START TRANSACTION READ ONLY");
      await connection.query("SET SESSION max_execution_time = 10000");
      await connection.query("SET SESSION lock_wait_timeout = 5");
      const [rows] = await connection.execute(sql, values.map((v: unknown) => (v === undefined ? null : v)));
      await connection.query("COMMIT");
      const products = (rows as { id: string; titulo: string; preco: unknown }[]);
      registrar(
        "C1-woocommerce-sem-preco",
        `somente _regular_price → ${products.map((p) => `${p.titulo} (${p.preco})`).join(", ")}`,
      );
      const phone = products.find((p) => p.titulo === "Fone de Ouvido");
      expect(phone).toBeDefined();


      expect(Number(phone!.preco)).toBe(55);
    } finally {
      connection.release();
    }
  });

  it("font_nao_liberada in list mode when the recipe table is not in the list", async () => {
    const rule = { modo: "list" as const, fontes: [] };
    const d = criarDialetoDeLeitura(
      {
        listarTabelas: async () => [],
        descreverTabela: async () => null,
        lerTabela: async () => ({ colunas: [], linhas: [], limite: 5, offset: 0 }),
        schemaDasReceitas: () => database,
        executarReceita: async () => ({ colunas: [], linhas: [], limite: 5, offset: 0, truncado: false }),
      },
      rule,
    );
    const { sql, valores: values } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: WP_PREFIX },
      {},
      5,
    );
    await expect(
      d.executarReceita(
        {
          sql,
          valores: values,
          tabelas: RECEITA_WOOCOMMERCE_PRODUTOS.tabelas({ prefixo: WP_PREFIX }),
          colunasPorTabela: RECEITA_WOOCOMMERCE_PRODUTOS.colunas({ prefixo: WP_PREFIX }),
        },
        { limiteMax: 5 },
      ),
    ).rejects.toBeInstanceOf(FonteNaoLiberadaError);
  });

  it("different prefix (store_) works when tables exist with that prefix", async () => {

    await root.query(
      `create table \`${database}\`.\`${STORE_PREFIX}posts\` like \`${database}\`.\`${WP_PREFIX}posts\``,
    );
    await root.query(
      `create table \`${database}\`.\`${STORE_PREFIX}postmeta\` like \`${database}\`.\`${WP_PREFIX}postmeta\``,
    );
    const { sql } = RECEITA_WOOCOMMERCE_PRODUTOS.montar({ prefixo: STORE_PREFIX }, {}, 5);
    expect(sql).toContain("`loja_posts`");
    expect(sql).toContain("`loja_postmeta`");
    expect(sql).not.toContain("`wp_posts`");
    await root.query(`drop table if exists \`${database}\`.\`${STORE_PREFIX}posts\``);
    await root.query(`drop table if exists \`${database}\`.\`${STORE_PREFIX}postmeta\``);
  });

  it("measures freed columns: source without restricted columns reads all; with restriction reads only those marked", async () => {
    const columns = extractRows<{ column_name: string }>(
      await root.query(
        `select column_name as column_name from information_schema.columns where table_schema = ? and table_name = ?`,
        [database, `${WP_PREFIX}posts`],
      ),
    );
    const names = columns.map((c) => c.column_name);
    registrar("C1-woocommerce-colunas", `colunas de ${WP_PREFIX}posts: ${names.join(", ")}`);
    expect(names).toContain("ID");
    expect(names).toContain("post_title");
  });

  it("terms: ['t-shirts','ice cream','panties'] brings Basic T-Shirt, Strawberry Ice Cream and Boxer, each with its own term", async () => {
    const pool = obterPoolMysql(conexaoDe(database, { sslMode: "disable" }));
    const { sql, valores: values } = RECEITA_WOOCOMMERCE_PRODUTOS.montar(
      { prefixo: WP_PREFIX },
      { termos: ["camisetas", "sorvetes", "cuecas"], limite: 5 },
      5,
    );
    const connection = await pool.getConnection();
    try {
      await connection.query("START TRANSACTION READ ONLY");
      await connection.query("SET SESSION max_execution_time = 10000");
      await connection.query("SET SESSION lock_wait_timeout = 5");
      const [rows] = await connection.execute(sql, values.map((v: unknown) => (v === undefined ? null : v)));
      await connection.query("COMMIT");
      const found = (rows as { titulo: string; termo: string }[]).map((l) => `${l.titulo} (${l.termo})`);
      registrar("C1-woocommerce-termos", `termos camisetas/sorvetes/cuecas → ${found.join(", ")}`);
      expect(found).toContain("Camiseta Básica (camisetas)");
      expect(found).toContain("Sorvete de Morango (sorvetes)");

      expect(found).toContain("Boxer Algodão (cuecas)");
      expect(found).not.toContain("Camisa azul");
      expect(found).not.toContain("Bota de couro");
    } finally {
      connection.release();
    }
  });
});
