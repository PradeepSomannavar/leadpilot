import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { criarDialetoDeLeitura, FonteNaoLiberadaError } from "@/lib/external-db/dialeto";
import { obterPoolMysql } from "@/lib/external-db/dialetos/mysql/conexao";
import { RECEITA_WORDPRESS_CONTEUDO } from "@/lib/external-db/receitas/wordpress-conteudo";
import { validarConsultaDeReceita } from "@/lib/external-db/receitas/validador";

import { apagarBanco, conectarComoRoot, conexaoDe, novoBanco, registrar } from "./ajudante";
import type { Root } from "./ajudante";

let root: Root;
let database: string;

const WP_PREFIX = "wp_";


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
      primary key (ID)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_520_ci;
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
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_unicode_520_ci;
  `);

  await q(`
    CREATE TABLE \`${database}\`.\`${WP_PREFIX}terms\` (\`term_id\` bigint unsigned NOT NULL AUTO_INCREMENT, \`name\` varchar(200) NOT NULL DEFAULT '',
      \`slug\` varchar(200) NOT NULL DEFAULT '', \`term_group\` bigint NOT NULL DEFAULT '0', PRIMARY KEY (\`term_id\`),
      KEY \`slug\` (\`slug\`(191)), KEY \`name\` (\`name\`(191))) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_520_ci;
  `);
  await q(`
    CREATE TABLE \`${database}\`.\`${WP_PREFIX}term_taxonomy\` (\`term_taxonomy_id\` bigint unsigned NOT NULL AUTO_INCREMENT, \`term_id\` bigint unsigned NOT NULL DEFAULT '0',
      \`taxonomy\` varchar(32) NOT NULL DEFAULT '', \`description\` longtext NOT NULL, \`parent\` bigint unsigned NOT NULL DEFAULT '0',
      \`count\` bigint NOT NULL DEFAULT '0', PRIMARY KEY (\`term_taxonomy_id\`), UNIQUE KEY \`term_id_taxonomy\` (\`term_id\`,\`taxonomy\`),
      KEY \`taxonomy\` (\`taxonomy\`)) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_520_ci;
  `);
  await q(`
    CREATE TABLE \`${database}\`.\`${WP_PREFIX}term_relationships\` (\`object_id\` bigint unsigned NOT NULL DEFAULT '0', \`term_taxonomy_id\` bigint unsigned NOT NULL DEFAULT '0',
      \`term_order\` int NOT NULL DEFAULT '0', PRIMARY KEY (\`object_id\`,\`term_taxonomy_id\`), KEY \`term_taxonomy_id\` (\`term_taxonomy_id\`))
      DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_520_ci;
  `);
}


const TERMOS: { nome: string; slug: string; taxonomia: string; pai?: string }[] = [
  { nome: "Sorocaba", slug: "sorocaba", taxonomia: "localizacao" },
  { nome: "Centro", slug: "sorocaba-centro", taxonomia: "localizacao", pai: "sorocaba" },
  { nome: "Campolim", slug: "sorocaba-campolim", taxonomia: "localizacao", pai: "sorocaba" },
  { nome: "Jardim", slug: "sorocaba-jardim", taxonomia: "localizacao", pai: "sorocaba" },
  { nome: "Votorantim", slug: "votorantim", taxonomia: "localizacao" },
  { nome: "Centro", slug: "votorantim-centro", taxonomia: "localizacao", pai: "votorantim" },
  { nome: "Casa", slug: "casa", taxonomia: "tipo_imovel" },
  { nome: "Apartamento", slug: "apartamento", taxonomia: "tipo_imovel" },
  { nome: "Venda", slug: "venda", taxonomia: "finalidade" },
  { nome: "Rent", slug: "aluguel", taxonomia: "finalidade" },


  { nome: "Venda e Aluguel", slug: "venda-e-aluguel", taxonomia: "finalidade" },

  { nome: "Fiat", slug: "fiat", taxonomia: "marca_veiculo" },
  { nome: "Toyota", slug: "toyota", taxonomia: "marca_veiculo" },
  { nome: "Chevrolet", slug: "chevrolet", taxonomia: "marca_veiculo" },
  { nome: "Flex", slug: "flex", taxonomia: "combustivel" },
  { nome: "Gasolina", slug: "gasolina", taxonomia: "combustivel" },
];

const PROPERTIES: {
  titulo: string;
  postType?: string;
  status?: string;
  acf: boolean;
  metas: Record<string, string>;
  termos: string[];
}[] = [
  {
    titulo: "Casa Centro Sorocaba",
    acf: true,
    metas: {
      codigo: "IM-001",
      preco: "350000",
      quartos: "3",
      banheiros: "2",
      vagas: "2",
      area: "120",
      condominio: "450",
      status_imovel: "disponivel",
    },
    termos: ["sorocaba-centro", "sorocaba", "casa", "venda"],
  },
  {
    titulo: "Apartamento Centro Votorantim",
    acf: true,
    metas: { codigo: "IM-002", preco: "480000", quartos: "2", area: "65", status_imovel: "disponivel" },
    termos: ["votorantim-centro", "votorantim", "apartamento", "venda"],
  },
  {
    titulo: "Casa Campolim",
    acf: true,
    metas: {
      codigo: "IM-003",
      preco: "650.000,00",
      quartos: "4",
      suites: "1",
      area: "200",
      status_imovel: "disponivel",
    },
    termos: ["sorocaba-campolim", "sorocaba", "casa", "venda"],
  },
  {


    titulo: "Sala Comercial para Aluguel",
    acf: true,
    metas: { codigo: "IM-004", aluguel: "3.500,00", quartos: "1", area: "40", status_imovel: "disponivel" },
    termos: ["sorocaba-centro", "sorocaba", "apartamento", "aluguel"],
  },
  {

    titulo: "Cobertura Vendida",
    acf: true,
    metas: { codigo: "IM-005", preco: "900000", quartos: "4", area: "300", status_imovel: "vendido" },
    termos: ["sorocaba-centro", "sorocaba", "casa", "venda"],
  },
  {

    titulo: "Casa Dois Bairros",
    acf: true,
    metas: { codigo: "IM-006", preco: "420000", quartos: "3", area: "140", status_imovel: "disponivel" },
    termos: ["sorocaba-centro", "sorocaba-campolim", "sorocaba", "casa", "venda"],
  },
  {
    titulo: "Apartamento Preço Americano",
    acf: true,
    metas: { codigo: "IM-007", preco: "650,000.00", quartos: "2", area: "70", status_imovel: "disponivel" },
    termos: ["sorocaba-jardim", "sorocaba", "apartamento", "venda"],
  },
  {
    titulo: "Apartamento Símbolo",
    acf: true,
    metas: { codigo: "IM-008", preco: "R$ 780.000,00", quartos: "2", area: "60", status_imovel: "disponivel" },
    termos: ["sorocaba-jardim", "sorocaba", "apartamento", "venda"],
  },
  {
    titulo: "Casa Preço Sob Consulta",
    acf: true,
    metas: { codigo: "IM-009", preco: "Consulte", quartos: "2", area: "80", status_imovel: "disponivel" },
    termos: ["sorocaba-jardim", "sorocaba", "casa", "venda"],
  },
  {
    titulo: "Apartamento Milhar",
    acf: true,
    metas: { codigo: "IM-010", preco: "1.200.000", quartos: "3", area: "90", status_imovel: "disponivel" },
    termos: ["sorocaba-jardim", "sorocaba", "apartamento", "venda"],
  },
  {
    titulo: "Apartamento Decimal",
    acf: true,
    metas: { codigo: "IM-011", preco: "650000.50", quartos: "2", area: "75", status_imovel: "disponivel" },
    termos: ["sorocaba-jardim", "sorocaba", "apartamento", "venda"],
  },
  {
    titulo: "Rascunho Invisível",
    status: "draft",
    acf: true,
    metas: { codigo: "IM-012", preco: "350000", quartos: "2", status_imovel: "disponivel" },
    termos: ["sorocaba-centro", "sorocaba", "casa", "venda"],
  },
  {
    titulo: "Artigo do Blog",
    postType: "post",
    acf: true,
    metas: { codigo: "IM-013", preco: "1000", quartos: "1", status_imovel: "disponivel" },
    termos: ["sorocaba-centro", "sorocaba", "casa", "venda"],
  },
  {


    titulo: "Casa Jet Centro",
    postType: "imovel_jet",
    acf: false,
    metas: { codigo: "IM-JET-001", preco: "300000", quartos: "2", area: "90", status_imovel: "disponivel" },
    termos: ["sorocaba-centro", "sorocaba", "casa", "venda"],
  },
  {
    titulo: "Loja Mista",
    acf: true,
    metas: { codigo: "IM-014", preco: "380000", quartos: "1", area: "55", status_imovel: "disponivel" },
    termos: ["sorocaba-centro", "sorocaba", "apartamento", "venda-e-aluguel"],
  },
  {

    titulo: "Galpão Mista com Aluguel",
    acf: true,
    metas: { codigo: "IM-015", aluguel: "4.500,00", quartos: "1", area: "120", status_imovel: "disponivel" },
    termos: ["sorocaba-centro", "sorocaba", "apartamento", "venda-e-aluguel", "aluguel"],
  },
];

const VEHICLES: {
  titulo: string;
  status?: string;
  metas: Record<string, string>;
  termos: string[];
}[] = [
  {
    titulo: "Fiat Uno 2020",
    metas: { ano: "2020", km: "80000", preco: "45000", cambio: "manual", status_veiculo: "disponivel" },
    termos: ["fiat", "flex"],
  },
  {
    titulo: "Fiat Palio 2021",
    metas: { ano: "2021", km: "30000", preco: "55000", cambio: "manual", status_veiculo: "disponivel" },
    termos: ["fiat", "gasolina"],
  },
  {
    titulo: "Toyota Corolla 2023 Vendido",
    metas: { ano: "2023", km: "10000", preco: "120000", cambio: "automatico", status_veiculo: "vendido" },
    termos: ["toyota", "flex"],
  },
  {
    titulo: "Chevrolet Onix 2022 Rascunho",
    status: "draft",
    metas: { ano: "2022", km: "5000", preco: "90000", cambio: "manual", status_veiculo: "disponivel" },
    termos: ["chevrolet", "flex"],
  },
];


const FIXED_PROPERTIES = {
  prefixo: WP_PREFIX,
  post_type: "imovel",
  campos: [
    { chave: "codigo", rotulo: "Code", meta_key: "codigo", tipo: "texto", filtro: "nenhum" },
    { chave: "preco", rotulo: "Selling price", meta_key: "preco", tipo: "preco", filtro: "maximo" },
    { chave: "aluguel", rotulo: "Rent", meta_key: "aluguel", tipo: "preco", filtro: "maximo" },
    { chave: "condominio", rotulo: "Condo fee", meta_key: "condominio", tipo: "preco", filtro: "nenhum" },
    { chave: "quartos", rotulo: "Bedrooms", meta_key: "quartos", tipo: "numero", filtro: "minimo" },
    { chave: "suites", rotulo: "Suites", meta_key: "suites", tipo: "numero", filtro: "minimo" },
    { chave: "banheiros", rotulo: "Bathrooms", meta_key: "banheiros", tipo: "numero", filtro: "nenhum" },
    { chave: "vagas", rotulo: "Parking spaces", meta_key: "vagas", tipo: "numero", filtro: "minimo" },
    { chave: "area", rotulo: "Area", meta_key: "area", tipo: "numero", filtro: "minimo" },
  ],
  categorias: [
    { chave: "bairro", rotulo: "Neighborhood", taxonomia: "localizacao", nivel: "filho", filtro: "contem" },
    { chave: "cidade", rotulo: "City", taxonomia: "localizacao", nivel: "raiz", filtro: "contem" },
    { chave: "tipo", rotulo: "Type", taxonomia: "tipo_imovel", nivel: "qualquer", filtro: "contem" },
    { chave: "finalidade", rotulo: "Purpose", taxonomia: "finalidade", nivel: "qualquer", filtro: "igual" },
  ],
  esconder: { meta_key: "status_imovel", valores: ["vendido", "alugado"] },
};


const FIXED_VEHICLES = {
  prefixo: WP_PREFIX,
  post_type: "veiculo",
  campos: [
    { chave: "ano", rotulo: "Ano", meta_key: "ano", tipo: "numero", filtro: "minimo" },
    { chave: "km", rotulo: "Quilometragem", meta_key: "km", tipo: "numero", filtro: "maximo" },
    { chave: "preco", rotulo: "Price", meta_key: "preco", tipo: "preco", filtro: "maximo" },
    { chave: "cambio", rotulo: "Câmbio", meta_key: "cambio", tipo: "texto", filtro: "contem" },
  ],
  categorias: [
    { chave: "marca", rotulo: "Branding", taxonomia: "marca_veiculo", nivel: "qualquer", filtro: "contem" },
    { chave: "combustivel", rotulo: "Combustível", taxonomia: "combustivel", nivel: "qualquer", filtro: "igual" },
  ],
  esconder: { meta_key: "status_veiculo", valores: ["vendido", "alugado"] },
};

async function seeds(root: Root, database: string): Promise<void> {
  const q = (sql: string, params: unknown[] = []) => root.query(sql, params);


  const termIdBySlug = new Map<string, number>();
  for (const term of TERMOS) {
    await q(
      `insert into \`${database}\`.\`${WP_PREFIX}terms\` (name, slug) values (?, ?)`,
      [term.nome, term.slug],
    );
    const id = Number(
      (extractRows<{ id: number }>(await q(`select LAST_INSERT_ID() as id`))[0] as { id: number })
        ?.id ?? 0,
    );
    termIdBySlug.set(term.slug, id);
  }

  const ttIdBySlug = new Map<string, number>();
  for (const term of TERMOS) {
    const termId = termIdBySlug.get(term.slug)!;
    const pai = term.pai ? termIdBySlug.get(term.pai)! : 0;
    await q(
      `insert into \`${database}\`.\`${WP_PREFIX}term_taxonomy\` (term_id, taxonomy, description, parent, count) values (?, ?, '', ?, 0)`,
      [termId, term.taxonomia, pai],
    );
    const id = Number(
      (extractRows<{ id: number }>(await q(`select LAST_INSERT_ID() as id`))[0] as { id: number })
        ?.id ?? 0,
    );
    ttIdBySlug.set(term.slug, id);
  }


  const seedsPost = async (
    post: { titulo: string; postType?: string; status?: string; acf?: boolean; metas: Record<string, string>; termos: string[] },
    postTypePadrao: string,
  ): Promise<void> => {
    const postType = post.postType ?? postTypePadrao;
    const status = post.status ?? "publish";
    await q(
      `insert into \`${database}\`.\`${WP_PREFIX}posts\` (post_title, post_type, post_status, guid) values (?, ?, ?, ?)`,
      [post.titulo, postType, status, `http://exemplo/?p=${post.titulo}`],
    );
    const postId = Number(
      (extractRows<{ id: number }>(await q(`select LAST_INSERT_ID() as id`))[0] as { id: number })
        ?.id ?? 0,
    );

    for (const [key, value] of Object.entries(post.metas)) {
      await q(
        `insert into \`${database}\`.\`${WP_PREFIX}postmeta\` (post_id, meta_key, meta_value) values (?, ?, ?)`,
        [postId, key, value],
      );

      if (post.acf) {
        await q(
          `insert into \`${database}\`.\`${WP_PREFIX}postmeta\` (post_id, meta_key, meta_value) values (?, ?, ?)`,
          [postId, `_${key}`, `${key}_${postId}`],
        );
      }
    }

    for (const slug of post.termos) {
      await q(
        `insert into \`${database}\`.\`${WP_PREFIX}term_relationships\` (object_id, term_taxonomy_id) values (?, ?)`,
        [postId, ttIdBySlug.get(slug)!],
      );
    }
  };

  for (const imovel of PROPERTIES) await seedsPost(imovel, "imovel");
  for (const vehicle of VEHICLES) await seedsPost(vehicle, "veiculo");
}

describe("wordpress-content recipe against real MySQL 8", () => {
  beforeAll(async () => {
    root = await conectarComoRoot();
    database = await novoBanco(root, "wordpress-conteudo");
    await createTablesWP(root, database);
    await seeds(root, database);
  });

  afterAll(async () => {
    await apagarBanco(root, database);
    await root.end().catch(() => undefined);
  });


  async function query(
    search: Record<string, unknown>,
    limit = 5,
    fixed: unknown = FIXED_PROPERTIES,
  ): Promise<Record<string, unknown>[]> {
    const pool = obterPoolMysql(conexaoDe(database, { sslMode: "disable" }));
    const { sql, valores: values } = RECEITA_WORDPRESS_CONTEUDO.montar(fixed, search, limit);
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
    rows.map((l) => String(l.titulo ?? ""));

  it("measures DDL and created tables", async () => {
    const tables = extractRows<{ table_name: string }>(
      await root.query(
        `select table_name as table_name from information_schema.tables where table_schema = ?`,
        [database],
      ),
    );
    registrar("C1-wordpress-conteudo", `tabelas: ${tables.map((t) => t.table_name).join(", ")}`);
    expect(tables.map((t) => t.table_name).sort()).toEqual(
      [
        `${WP_PREFIX}posts`,
        `${WP_PREFIX}postmeta`,
        `${WP_PREFIX}terms`,
        `${WP_PREFIX}term_taxonomy`,
        `${WP_PREFIX}term_relationships`,
      ].sort(),
    );
  });

  it("assembles SQL and passes the validator with the allowed tables", () => {
    const { sql, valores: values } = RECEITA_WORDPRESS_CONTEUDO.montar(FIXED_PROPERTIES, {}, 5);
    const tables = RECEITA_WORDPRESS_CONTEUDO.tabelas(FIXED_PROPERTIES);
    expect(() => validarConsultaDeReceita(sql, tables)).not.toThrow();
    expect(values).toContain("imovel");
    expect(values).toContain("publish");
    expect(values).toContain("localizacao");
    expect(sql.split("?").length - 1).toBe(values.length);
  });

  it("the key that is MySQL's RESERVED WORD comes out in the query (the real 'key')", async () => {
    const fixedWithKey = {
      ...FIXED_PROPERTIES,
      campos: [
        { chave: "key", rotulo: "Chave do anúncio", meta_key: "codigo", tipo: "texto", filtro: "contem" },
      ],
      categorias: [],
    };
    const rows = await query({ filtros: { key: "IM-001" } }, 5, fixedWithKey);
    registrar(
      "C1-wordpress-conteudo-chave-reservada",
      `chave 'key' → ${titles(rows).join(", ")}`,
    );
    expect(titles(rows)).toEqual(["Casa Centro Sorocaba"]);

    expect(String(rows[0]?.key)).toBe("IM-001");
  });

  it("CAUSE 1 — neighborhood only in category: the search finds the property in the neighborhood", async () => {
    const rows = await query({ filtros: { bairro: "campolim" } });
    registrar(
      "C1-wordpress-conteudo-bairro-categoria",
      `bairro 'campolim' → ${titles(rows).join(", ")}`,
    );
    expect(titles(rows)).toContain("Casa Campolim");
    expect(titles(rows)).not.toContain("Casa Centro Sorocaba");
  });

  it("CAUSE 2 — rental-only property appears in the rental and disappears at the maximum price", async () => {
    const inRental = await query({ filtros: { finalidade: "aluguel" } });
    registrar(
      "C1-wordpress-conteudo-finalidade-aluguel",
      `finalidade 'aluguel' → ${titles(inRental).join(", ")}`,
    );
    expect(titles(inRental)).toContain("Sala Comercial para Aluguel");

    const inPrice = await query({ filtros: { preco: 600000 } });
    expect(titles(inPrice)).not.toContain("Sala Comercial para Aluguel");

    const until3500 = await query({ filtros: { aluguel: 3500 } });
    expect(titles(until3500)).toContain("Sala Comercial para Aluguel");
    const until3000 = await query({ filtros: { aluguel: 3000 } });
    expect(titles(until3000)).not.toContain("Sala Comercial para Aluguel");
  });

  it("CAUSE 3 — sold property never appears", async () => {
    const rows = await query({});
    registrar("C1-wordpress-conteudo-vendido", `sem filtro → ${titles(rows).join(", ")}`);
    expect(titles(rows)).not.toContain("Cobertura Vendida");

    const largos = await query({ filtros: { preco: 2000000 } }, 20);
    expect(titles(largos)).not.toContain("Cobertura Vendida");
  });

  it("CAUSE 4 — type and purpose filter by category", async () => {
    const casas = await query({ filtros: { tipo: "casa" } }, 20);
    registrar("C1-wordpress-conteudo-tipo", `tipo 'casa' → ${titles(casas).join(", ")}`);
    expect(titles(casas).length).toBeGreaterThan(0);
    for (const row of casas) {
      expect(String(row.tipo)).toContain("Casa");
      expect(String(row.tipo)).not.toContain("Apartamento");
    }

    const toSale = await query({ filtros: { finalidade: "venda" } }, 20);
    registrar(
      "C1-wordpress-conteudo-finalidade-venda",
      `finalidade 'venda' → ${titles(toSale).join(", ")}`,
    );
    expect(titles(toSale).length).toBeGreaterThan(0);
    for (const row of toSale) {
      expect(String(row.finalidade)).toContain("Venda");
    }

    const bySlug = await query({ filtros: { finalidade: "venda" } }, 20);
    expect(titles(bySlug)).toContain("Casa Centro Sorocaba");
  });

  it("the purpose is for EQUALITY: the term 'Sale and Rent' is not 'rent'", async () => {
    const inRental = await query({ filtros: { finalidade: "aluguel" } }, 20);
    registrar(
      "C1-wordpress-conteudo-finalidade-igualdade",
      `finalidade 'aluguel' → ${titles(inRental).join(", ")}`,
    );


    expect(titles(inRental)).not.toContain("Loja Mista");

    expect(titles(inRental)).toContain("Galpão Mista com Aluguel");

    const inSale = await query({ filtros: { finalidade: "venda" } }, 20);
    registrar(
      "C1-wordpress-conteudo-finalidade-igualdade-venda",
      `finalidade 'venda' → ${titles(inSale).join(", ")}`,
    );

    expect(titles(inSale)).not.toContain("Loja Mista");
    expect(titles(inSale)).not.toContain("Galpão Mista com Aluguel");
  });

  it("level: the neighborhood finds the Center of Sorocaba and Votorantim; the city, just hers", async () => {
    const centros = await query({ filtros: { bairro: "centro" } }, 20);
    registrar(
      "C1-wordpress-conteudo-nivel-bairro",
      `bairro 'centro' → ${titles(centros).join(", ")}`,
    );
    expect(titles(centros)).toContain("Casa Centro Sorocaba");
    expect(titles(centros)).toContain("Apartamento Centro Votorantim");

    const votorantim = await query({ filtros: { cidade: "votorantim" } }, 20);
    registrar(
      "C1-wordpress-conteudo-nivel-cidade",
      `cidade 'votorantim' → ${titles(votorantim).join(", ")}`,
    );
    expect(titles(votorantim)).toEqual(["Apartamento Centro Votorantim"]);
  });

  it("draft and other post_type never appear", async () => {
    const rows = await query({}, 20);
    expect(titles(rows)).not.toContain("Rascunho Invisível");
    expect(titles(rows)).not.toContain("Artigo do Blog");
  });

  it("the property with TWO terms in the same taxonomy appears ONCE", async () => {
    const rows = await query({ filtros: { bairro: "centro" } }, 20);
    const twoBairros = rows.filter((l) => l.titulo === "Casa Dois Bairros");
    registrar(
      "C1-wordpress-conteudo-dois-termos",
      `Casa Dois Bairros: ${twoBairros.length} linha(s), bairro='${twoBairros[0]?.bairro ?? ""}'`,
    );
    expect(twoBairros).toHaveLength(1);

    expect(String(twoBairros[0]?.bairro)).toContain("Centro");
    expect(String(twoBairros[0]?.bairro)).toContain("Campolim");
  });

  it("JetEngine in standard mode (simple meta, other post_type) works the same", async () => {
    const fixedJet = { ...FIXED_PROPERTIES, post_type: "imovel_jet" };
    const rows = await query({ filtros: { bairro: "centro" } }, 20, fixedJet);
    registrar("C1-wordpress-conteudo-jetengine", `JetEngine → ${titles(rows).join(", ")}`);
    expect(titles(rows)).toEqual(["Casa Jet Centro"]);

    const ofAcf = await query({ filtros: { bairro: "centro" } }, 20);
    expect(titles(ofAcf)).not.toContain("Casa Jet Centro");
  });

  it("the price formats are still valid (the previous repair)", async () => {
    const brazilian = await query({ filtros: { bairro: "campolim" } });
    const rowBrazilian = brazilian.find((l) => l.titulo === "Casa Campolim");
    expect(rowBrazilian).toBeDefined();
    expect(Number(rowBrazilian!.preco)).toBe(650000);

    const americano = await query({ filtros: { bairro: "jardim", preco: 1000 } });
    expect(titles(americano)).not.toContain("Apartamento Preço Americano");
    const americano2 = await query({ filtros: { bairro: "jardim", preco: 700000 } });
    const rowAmericana = americano2.find((l) => l.titulo === "Apartamento Preço Americano");
    expect(rowAmericana).toBeDefined();
    expect(Number(rowAmericana!.preco)).toBe(650000);

    const symbol = await query({ filtros: { bairro: "jardim", preco: 300000 } });
    expect(titles(symbol)).not.toContain("Apartamento Símbolo");
    const symbol2 = await query({ filtros: { bairro: "jardim", preco: 800000 } });
    const rowSymbol = symbol2.find((l) => l.titulo === "Apartamento Símbolo");
    expect(rowSymbol).toBeDefined();
    expect(Number(rowSymbol!.preco)).toBe(780000);

    const withoutNumber = await query({ filtros: { bairro: "jardim" } });
    const rowWithoutNumber = withoutNumber.find((l) => l.titulo === "Casa Preço Sob Consulta");
    expect(rowWithoutNumber).toBeDefined();
    expect(rowWithoutNumber!.preco ?? null).toBeNull();

    const milhar = await query({ filtros: { bairro: "jardim", preco: 1300000 } });
    const rowMilhar = milhar.find((l) => l.titulo === "Apartamento Milhar");
    expect(rowMilhar).toBeDefined();
    expect(Number(rowMilhar!.preco)).toBe(1200000);

    const decimal = await query({ filtros: { bairro: "jardim", preco: 650001 } });
    const rowDecimal = decimal.find((l) => l.titulo === "Apartamento Decimal");
    expect(rowDecimal).toBeDefined();
    expect(Number(rowDecimal!.preco)).toBe(650000.5);
  });


  describe("the same recipe, the vehicle niche", () => {
    const queryVehicle = (filters: Record<string, string | number>, limit = 20) =>
      query({ filtros: filters }, limit, FIXED_VEHICLES);

    it("the brand is a category: the filter by brand finds cars from that brand", async () => {
      const rows = await queryVehicle({ marca: "fiat" });
      registrar("C1-wordpress-conteudo-veiculo-marca", `marca 'fiat' → ${titles(rows).join(", ")}`);
      expect(titles(rows).sort()).toEqual(["Fiat Palio 2021", "Fiat Uno 2020"]);
    });

    it("minimum year: only the car that passes the year enters", async () => {
      const rows = await queryVehicle({ ano: 2020 });
      registrar("C1-wordpress-conteudo-veiculo-ano", `ano >= 2020 → ${titles(rows).join(", ")}`);

      expect(titles(rows).sort()).toEqual(["Fiat Palio 2021", "Fiat Uno 2020"]);
    });

    it("maximum mileage: the car that passes the limit enters", async () => {
      const rows = await queryVehicle({ km: 60000 });
      registrar("C1-wordpress-conteudo-veiculo-km", `km <= 60000 → ${titles(rows).join(", ")}`);
      expect(titles(rows)).toEqual(["Fiat Palio 2021"]);

      expect(titles(rows)).not.toContain("Fiat Uno 2020");
    });

    it("fuel for equality: the term is 'flex' or nothing", async () => {
      const rows = await queryVehicle({ combustivel: "flex" });
      registrar(
        "C1-wordpress-conteudo-veiculo-combustivel",
        `combustível 'flex' → ${titles(rows).join(", ")}`,
      );
      expect(titles(rows)).toEqual(["Fiat Uno 2020"]);

      expect(titles(rows)).not.toContain("Toyota Corolla 2023 Vendido");
    });

    it("exchange by content: the text matches by piece", async () => {
      const rows = await queryVehicle({ cambio: "manual" });
      registrar(
        "C1-wordpress-conteudo-veiculo-cambio",
        `câmbio 'manual' → ${titles(rows).join(", ")}`,
      );
      expect(titles(rows).sort()).toEqual(["Fiat Palio 2021", "Fiat Uno 2020"]);
    });

    it("the sold and the draft never appear", async () => {
      const rows = await queryVehicle({});
      expect(titles(rows)).not.toContain("Toyota Corolla 2023 Vendido");
      expect(titles(rows)).not.toContain("Chevrolet Onix 2022 Rascunho");
      expect(titles(rows).sort()).toEqual(["Fiat Palio 2021", "Fiat Uno 2020"]);
    });

    it("the property configuration does not find a vehicle (the type of post dictates)", async () => {
      const rows = await query({}, 20);
      const titlesVehicles = VEHICLES.map((v) => v.titulo);
      for (const row of rows) {
        expect(titlesVehicles).not.toContain(String(row.titulo));
      }
      expect(titles(rows)).not.toHaveLength(0);
    });
  });

  it("font_not_released when the category is mapped and the term table has not been released", async () => {
    const rule = {
      modo: "list" as const,
      fontes: [
        { schema: database, tabela: `${WP_PREFIX}posts`, colunas: null, descricao: "" },
        { schema: database, tabela: `${WP_PREFIX}postmeta`, colunas: null, descricao: "" },
        { schema: database, tabela: `${WP_PREFIX}terms`, colunas: null, descricao: "" },
        { schema: database, tabela: `${WP_PREFIX}term_taxonomy`, colunas: null, descricao: "" },

      ],
    };
    const d = criarDialetoDeLeitura(
      {
        listarTabelas: async () => [],
        descreverTabela: async () => null,
        lerTabela: async () => ({ colunas: [], linhas: [], limite: 5, offset: 0 }),
        schemaDasReceitas: () => database,
        executarReceita: async () => ({
          colunas: [],
          linhas: [],
          limite: 5,
          offset: 0,
          truncado: false,
        }),
      },
      rule,
    );
    const { sql, valores: values } = RECEITA_WORDPRESS_CONTEUDO.montar(FIXED_PROPERTIES, {}, 5);
    await expect(
      d.executarReceita(
        {
          sql,
          valores: values,
          tabelas: RECEITA_WORDPRESS_CONTEUDO.tabelas(FIXED_PROPERTIES),
          colunasPorTabela: RECEITA_WORDPRESS_CONTEUDO.colunas(FIXED_PROPERTIES),
        },
        { limiteMax: 5 },
      ),
    ).rejects.toBeInstanceOf(FonteNaoLiberadaError);
  });
});
