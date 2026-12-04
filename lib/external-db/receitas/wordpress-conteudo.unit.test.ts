import { describe, expect, it } from "vitest";

import {
  RECEITA_WORDPRESS_CONTEUDO,
  chaveDoRotulo,
  chaveUnica,
  descreverFiltrosDaInstancia,
  validarFiltrosDaBusca,
} from "./wordpress-conteudo";
import { MODELO_EM_BRANCO, MODELO_IMOVEIS, categoriasDoModelo, camposDoModelo } from "./modelos-wordpress";
import { validarConsultaDeReceita } from "./validador";


const FIXED_REAL_ESTATE = {
  prefixo: "wp_",
  post_type: "imovel",
  campos: [
    { chave: "codigo", rotulo: "Code", meta_key: "codigo", tipo: "texto", filtro: "nenhum" },
    { chave: "preco", rotulo: "Selling price", meta_key: "preco", tipo: "preco", filtro: "maximo" },
    { chave: "quartos", rotulo: "Bedrooms", meta_key: "quartos", tipo: "numero", filtro: "minimo" },
  ],
  categorias: [
    {
      chave: "bairro",
      rotulo: "Neighborhood",
      taxonomia: "localizacao",
      nivel: "filho",
      filtro: "contem",
    },
    {
      chave: "finalidade",
      rotulo: "Purpose",
      taxonomia: "finalidade",
      nivel: "qualquer",
      filtro: "igual",
    },
  ],
  esconder: { meta_key: "status_imovel", valores: ["vendido", "alugado"] },
};


const FIXED_VEHICLES = {
  prefixo: "wp_",
  post_type: "veiculo",
  campos: [
    { chave: "ano", rotulo: "Ano", meta_key: "ano", tipo: "numero", filtro: "minimo" },
    { chave: "km", rotulo: "Quilometragem", meta_key: "km", tipo: "numero", filtro: "maximo" },
    { chave: "preco", rotulo: "Price", meta_key: "preco", tipo: "preco", filtro: "maximo" },
    { chave: "cambio", rotulo: "Câmbio", meta_key: "cambio", tipo: "texto", filtro: "contem" },
  ],
  categorias: [
    {
      chave: "marca",
      rotulo: "Branding",
      taxonomia: "marca_veiculo",
      nivel: "qualquer",
      filtro: "contem",
    },
    {
      chave: "combustivel",
      rotulo: "Combustível",
      taxonomia: "combustivel",
      nivel: "qualquer",
      filtro: "igual",
    },
  ],
};


function render(sql: string, values: unknown[]): string {
  const parts = sql.split("?");
  if (parts.length - 1 !== values.length) {
    throw new Error(`esperava ${values.length} placeholders, achou ${parts.length - 1}`);
  }
  let text = "";
  for (let i = 0; i < parts.length; i++) {
    text += parts[i];
    if (i < values.length) {
      const v = values[i];
      text += typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : String(v);
    }
  }
  return text;
}

describe("wordpress-conteudo recipe unit coverage without MySQL", () => {
  describe("fixed-configuration Zod rules", () => {
    it("same code accepts real-estate and vehicle configurations", () => {
      expect(RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse(FIXED_REAL_ESTATE).success).toBe(true);
      expect(RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse(FIXED_VEHICLES).success).toBe(true);
    });

    it("Real Estate template passes Zod validation", () => {
      const fixedOfModel = {
        prefixo: "wp_",
        post_type: MODELO_IMOVEIS.post_type,
        campos: camposDoModelo(MODELO_IMOVEIS),
        categorias: categoriasDoModelo(MODELO_IMOVEIS),
        ...(MODELO_IMOVEIS.esconder ? { esconder: MODELO_IMOVEIS.esconder } : {}),
      };
      const parsed = RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse(fixedOfModel);
      expect(parsed.success, JSON.stringify(parsed.success ? {} : parsed.error.issues)).toBe(
        true,
      );
    });

    it("rejects duplicate data keys to prevent duplicate output fields", () => {
      const parsedLocal1 = RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse({
        ...FIXED_REAL_ESTATE,
        campos: [
          ...FIXED_REAL_ESTATE.campos,
          { chave: "bairro", rotulo: "Other", meta_key: "bairro2", tipo: "texto", filtro: "nenhum" },
        ],
      });
      expect(parsedLocal1.success).toBe(false);
    });

    it("rejects reserved id, titulo and link output keys", () => {
      for (const reserved of ["id", "titulo", "link"]) {
        const parsedLocal2 = RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse({
          ...FIXED_REAL_ESTATE,
          campos: [
            {
              chave: reserved,
              rotulo: "Conflito",
              meta_key: "conflito",
              tipo: "texto",
              filtro: "nenhum",
            },
          ],
        });
        expect(parsedLocal2.success, `aceitou a chave reservada ${reserved}`).toBe(false);
      }
    });

    it("rejects content filters on nontext fields", () => {
      const parsedLocal3 = RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse({
        ...FIXED_REAL_ESTATE,
        campos: [
          { chave: "ano", rotulo: "Ano", meta_key: "ano", tipo: "numero", filtro: "contem" },
        ],
      });
      expect(parsedLocal3.success).toBe(false);
    });

    it("rejects min/max filters on text fields", () => {
      const parsedLocal4 = RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse({
        ...FIXED_REAL_ESTATE,
        campos: [
          { chave: "cor", rotulo: "Color", meta_key: "cor", tipo: "texto", filtro: "minimo" },
        ],
      });
      expect(parsedLocal4.success).toBe(false);
    });

    it("rejects invalid prefix, post_type, meta_key, taxonomy and keys", () => {
      const invalid: Record<string, unknown>[] = [
        { prefixo: "wp; drop table" },
        { post_type: "Imóvel" },
        { post_type: "" },
      ];
      for (const invalidLocal of invalid) {
        const parsedLocal5 = RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse({
          ...FIXED_REAL_ESTATE,
          ...invalidLocal,
        });
        expect(parsedLocal5.success, `aceitou ${JSON.stringify(invalidLocal)}`).toBe(false);
      }

      const metaKeyBad = RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse({
        ...FIXED_REAL_ESTATE,
        campos: [
          { chave: "x", rotulo: "X", meta_key: "meta; drop", tipo: "texto", filtro: "nenhum" },
        ],
      });
      expect(metaKeyBad.success).toBe(false);

      const taxonomyBad = RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse({
        ...FIXED_REAL_ESTATE,
        categorias: [
          {
            chave: "bairro",
            rotulo: "Neighborhood",
            taxonomia: "Localizacao",
            nivel: "filho",
            filtro: "contem",
          },
        ],
      });
      expect(taxonomyBad.success).toBe(false);

      const keyBad = RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse({
        ...FIXED_REAL_ESTATE,
        campos: [
          { chave: "Price", rotulo: "Price", meta_key: "preco", tipo: "texto", filtro: "nenhum" },
        ],
      });
      expect(keyBad.success).toBe(false);
    });

    it("rejects unknown keys and excess fields", () => {
      const strict = RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse({
        ...FIXED_REAL_ESTATE,
        foto: "imagem",
      });
      expect(strict.success).toBe(false);

      const many = Array.from({ length: 16 }, (_, i) => ({
        chave: `c${i}`,
        rotulo: `Campo ${i}`,
        meta_key: `c${i}`,
        tipo: "texto",
        filtro: "nenhum",
      }));
      expect(
        RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse({ ...FIXED_REAL_ESTATE, campos: many })
          .success,
      ).toBe(false);
    });

    it("rejects empty fields and over six categories", () => {
      expect(
        RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse({ ...FIXED_REAL_ESTATE, campos: [] })
          .success,
      ).toBe(false);

      const categories = Array.from({ length: 7 }, (_, i) => ({
        chave: `c${i}`,
        rotulo: `Categoria ${i}`,
        taxonomia: `cat${i}`,
        nivel: "qualquer",
        filtro: "nenhum",
      }));
      expect(
        RECEITA_WORDPRESS_CONTEUDO.parametrosFixos.safeParse({
          ...FIXED_REAL_ESTATE,
          categorias: categories,
        }).success,
      ).toBe(false);
    });
  });

  describe("search Zod rules", () => {
    it("accepts filters and limits", () => {
      const parsedLocal6 = RECEITA_WORDPRESS_CONTEUDO.parametrosDaBusca.safeParse({
        filtros: { bairro: "centro", ano: 2020 },
        limite: 3,
      });
      expect(parsedLocal6.success).toBe(true);
    });

    it("rejects excessive limits and unregistered keys", () => {
      expect(RECEITA_WORDPRESS_CONTEUDO.parametrosDaBusca.safeParse({ limite: 99 }).success).toBe(
        false,
      );
      expect(
        RECEITA_WORDPRESS_CONTEUDO.parametrosDaBusca.safeParse({ filtros: { bairro: "centro" }, x: 1 })
          .success,
      ).toBe(false);
    });
  });

  describe("search matches instance mapping", () => {
    it("absent instance filters produce readable errors", () => {
      expect(() =>
        validarFiltrosDaBusca(FIXED_VEHICLES, { filtros: { bairro: "centro" } }),
      ).toThrowError(/não existe nesta receita/);
    });

    it("rejection explains accepted instance filters", () => {
      let messageLocal = "";
      try {
        validarFiltrosDaBusca(FIXED_VEHICLES, { filtros: { bairro: "centro" } });
      } catch (err) {
        messageLocal = (err as Error).message;
      }
      expect(messageLocal).toContain("available filters:");
      expect(messageLocal).toContain("ano (Ano, mínimo)");
      expect(messageLocal).toContain("marca (Marca, contém)");
    });

    it("configured but nonfiltering fields reject instead of silently returning everything", () => {
      expect(() =>
        validarFiltrosDaBusca(FIXED_REAL_ESTATE, { filtros: { codigo: "IM-001" } }),
      ).toThrowError(/não pode ser filtrado/);
    });

    it("values must match filter types", () => {

      expect(() => validarFiltrosDaBusca(FIXED_VEHICLES, { filtros: { ano: "2020" } })).toThrowError(
        /espera um número/,
      );

      expect(() =>
        validarFiltrosDaBusca(FIXED_VEHICLES, { filtros: { cambio: 5 } }),
      ).toThrowError(/espera um texto/);
    });

    it("supported instance filters pass", () => {
      expect(() =>
        validarFiltrosDaBusca(FIXED_VEHICLES, {
          filtros: { ano: 2020, marca: "fiat", combustivel: "flex" },
        }),
      ).not.toThrow();
    });

    it("filter descriptions derive from fixed configuration in agent-readable format", () => {
      expect(descreverFiltrosDaInstancia(FIXED_VEHICLES)).toBe(
        "available filters: ano (Ano, mínimo); km (Quilometragem, máximo); preco (Preço, máximo); cambio (Câmbio, contém); marca (Marca, contém); combustivel (Combustível, igual)",
      );

      expect(descreverFiltrosDaInstancia(FIXED_REAL_ESTATE)).not.toContain("codigo");
    });
  });

  describe("generated SQL", () => {
    it("(a) real estate uses LEFT JOIN everywhere without mandatory joins", () => {
      const { sql, valores: valuesLocal } = RECEITA_WORDPRESS_CONTEUDO.montar(FIXED_REAL_ESTATE, {}, 5);
      expect(sql).toContain("post_type = ?");
      expect(sql).toContain("post_status = ?");
      expect(valuesLocal).toContain("imovel");
      expect(valuesLocal).toContain("publish");
      const removeSubqueries = (s: string): string => {
        const out: string[] = [];
        let i = 0;
        while (i < s.length) {
          if (/^\(select\b/i.test(s.slice(i))) {
            let prof = 0;
            let j = i;
            while (j < s.length) {
              if (s[j] === "(") prof += 1;
              else if (s[j] === ")") {
                prof -= 1;
                if (prof === 0) { j += 1; break; }
              }
              j += 1;
            }
            i = j;
            continue;
          }
          out.push(s[i]!);
          i += 1;
        }
        return out.join("");
      };
      const sqlWithoutSubqueries = removeSubqueries(sql);
      expect(sqlWithoutSubqueries.replace(/left join/gi, "")).not.toMatch(/\bjoin\b/i);
      expect(sql.match(/left join/gi)?.length).toBe(FIXED_REAL_ESTATE.campos.length);
      expect(sql.split("?").length - 1).toBe(valuesLocal.length);
    });

    it("(b) CATEGORY uses group_concat subquery", () => {
      const { sql, valores: valuesLocal2 } = RECEITA_WORDPRESS_CONTEUDO.montar(FIXED_REAL_ESTATE, {}, 5);
      expect(sql).toContain("group_concat");
      expect(sql).toContain("separator ', '");
      expect(sql).toContain("tt.taxonomy = ?");

      expect(sql).toContain("tt.parent <> 0");

      expect(sql).not.toContain("localizacao");
      expect(valuesLocal2).toContain("localizacao");
      expect(sql.split("?").length - 1).toBe(valuesLocal2.length);
    });

    it("(c) same code builds vehicle SQL", () => {
      const { sql, valores: valuesLocal3 } = RECEITA_WORDPRESS_CONTEUDO.montar(FIXED_VEHICLES, {}, 5);
      expect(valuesLocal3).toContain("veiculo");
      expect(sql).toContain("`mpreco`.meta_value");
      expect(sql.split("?").length - 1).toBe(valuesLocal3.length);
    });

    it("meta_key, slug and filter values always use ?, never SQL text", () => {
      const fixedRare = {
        prefixo: "wp_",
        post_type: "imovel",
        campos: [
          { chave: "codigo", rotulo: "Code", meta_key: "cod_x9", tipo: "texto", filtro: "nenhum" },
          { chave: "preco", rotulo: "Price", meta_key: "preco_x9", tipo: "preco", filtro: "maximo" },
        ],
        categorias: [
          {
            chave: "bairro",
            rotulo: "Neighborhood",
            taxonomia: "loc_x9",
            nivel: "filho",
            filtro: "contem",
          },
        ],
      };
      const { sql, valores: valuesLocal4 } = RECEITA_WORDPRESS_CONTEUDO.montar(
        fixedRare,
        { filtros: { bairro: "centro" } },
        5,
      );
      for (const raw of ["cod_x9", "preco_x9", "loc_x9"]) {
        expect(sql).not.toContain(raw);
      }
      expect(sql).not.toContain("meta_key = '");
      expect(sql).not.toContain("taxonomy = '");
      expect(sql.split("?").length - 1).toBe(valuesLocal4.length);
      for (const value of ["cod_x9", "preco_x9", "loc_x9", "%centro%"]) {
        expect(valuesLocal4).toContain(value);
      }
    });

    it("placeholders align with values in textual order", () => {
      const { sql, valores: valuesLocal5 } = RECEITA_WORDPRESS_CONTEUDO.montar(
        FIXED_REAL_ESTATE,
        { filtros: { bairro: "centro", quartos: 2, preco: 600000 }, limite: 3 },
        3,
      );
      const textLocal = render(sql, valuesLocal5);
      expect(textLocal).toContain("post_type = 'imovel'");
      expect(textLocal).toContain("post_status = 'publish'");
      expect(textLocal).toContain("meta_key = 'preco'");
      expect(textLocal).toContain("meta_key = 'quartos'");
      expect(textLocal).toContain("tt.taxonomy = 'localizacao'");
      expect(textLocal).toContain("limit 3");
    });

    it("category filtering uses EXISTS without multiplying rows", () => {
      const { sql } = RECEITA_WORDPRESS_CONTEUDO.montar(
        FIXED_REAL_ESTATE,
        { filtros: { bairro: "centro" } },
        5,
      );
      expect(sql).toContain("exists (select 1 from");
      expect(sql).toContain("tr.object_id = p.ID");

      expect(sql).toContain("lower(t.name) like ? escape '!'");
    });

    it("igual category filters match exact name or slug", () => {
      const { sql, valores: valuesLocal6 } = RECEITA_WORDPRESS_CONTEUDO.montar(
        FIXED_REAL_ESTATE,
        { filtros: { finalidade: "venda" } },
        5,
      );
      expect(sql).toContain("lower(t.name) = ? or lower(t.slug) = ?");

      expect(sql).not.toContain("%venda%");
      expect(valuesLocal6).toContain("venda");
      expect(sql.split("?").length - 1).toBe(valuesLocal6.length);
    });

    it("numeric filters cast values; prices use robust conversion", () => {
      const { sql, valores: valuesLocal7 } = RECEITA_WORDPRESS_CONTEUDO.montar(
        FIXED_VEHICLES,
        { filtros: { ano: 2020, km: 60000, preco: 90000 } },
        5,
      );
      expect(sql).toContain("(CAST(`mano`.meta_value AS DECIMAL(10,2))) >= ?");
      expect(sql).toContain("(CAST(`mkm`.meta_value AS DECIMAL(10,2))) <= ?");
      expect(sql).toContain("CASE");
      expect(sql).toContain("REGEXP");
      expect(valuesLocal7).toContain(2020);
      expect(valuesLocal7).toContain(60000);
      expect(valuesLocal7).toContain(90000);
    });

    it("text filters match substrings with escaped LIKE", () => {
      const { sql, valores: valuesLocal8 } = RECEITA_WORDPRESS_CONTEUDO.montar(
        FIXED_VEHICLES,
        { filtros: { cambio: "manual" } },
        5,
      );
      expect(sql).toContain("lower(`mcambio`.meta_value) like ? escape '!'");
      expect(valuesLocal8).toContain("%manual%");
    });

    it("hidden fields use NOT EXISTS exclusions", () => {
      const { sql, valores: valuesLocal9 } = RECEITA_WORDPRESS_CONTEUDO.montar(FIXED_REAL_ESTATE, {}, 5);
      expect(sql).toContain("not exists (select 1 from");
      expect(sql).toContain("lower(`mesconder`.meta_value) in (?, ?)");
      expect(valuesLocal9).toContain("status_imovel");
      expect(valuesLocal9).toContain("vendido");
      expect(valuesLocal9).toContain("alugado");

      const textLocal2 = render(sql, valuesLocal9);
      expect(textLocal2).toContain("meta_key = 'status_imovel'");
      expect(textLocal2).toContain("in ('vendido', 'alugado')");
    });

    it("no hide rules exclude no posts", () => {
      const withoutHide: Record<string, unknown> = { ...FIXED_REAL_ESTATE };
      delete withoutHide.esconder;
      const { sql } = RECEITA_WORDPRESS_CONTEUDO.montar(withoutHide, {}, 5);
      expect(sql).not.toContain("not exists");
    });

    it("output follows contract: id, titulo, keyed data and link", () => {
      const { sql } = RECEITA_WORDPRESS_CONTEUDO.montar(FIXED_REAL_ESTATE, {}, 5);
      expect(sql).toContain("p.ID as id");
      expect(sql).toContain("p.post_title as titulo");
      expect(sql).toContain("as `codigo`");
      expect(sql).toContain("as `preco`");
      expect(sql).toContain("as `quartos`");
      expect(sql).toContain("as `bairro`");
      expect(sql).toContain("as `finalidade`");
      expect(sql).toContain("p.guid as link");
    });

    it("quotes OUTPUT aliases against MySQL reserved keys", () => {
      const fixedWithReserved = {
        prefixo: "wp_",
        post_type: "imovel",
        campos: [
          { chave: "key", rotulo: "Chave do anúncio", meta_key: "chave_imovel", tipo: "texto", filtro: "nenhum" },
          { chave: "order", rotulo: "Order", meta_key: "ordem_imovel", tipo: "numero", filtro: "nenhum" },
        ],
        categorias: [
          {
            chave: "rank",
            rotulo: "Position",
            taxonomia: "posicao",
            nivel: "qualquer",
            filtro: "contem",
          },
        ],
      };
      const { sql } = RECEITA_WORDPRESS_CONTEUDO.montar(fixedWithReserved, {}, 5);
      expect(sql).toContain("as `key`");
      expect(sql).toContain("as `order`");
      expect(sql).toContain("as `rank`");

      expect(sql).not.toMatch(/as (key|order|rank)\b/);

      expect(() =>
        validarConsultaDeReceita(sql, RECEITA_WORDPRESS_CONTEUDO.tabelas(fixedWithReserved)),
      ).not.toThrow();
    });

    it("SQL passes with allowed tables and fails without category tables", () => {
      const { sql } = RECEITA_WORDPRESS_CONTEUDO.montar(FIXED_REAL_ESTATE, {}, 5);
      const withCategory = RECEITA_WORDPRESS_CONTEUDO.tabelas(FIXED_REAL_ESTATE);
      expect(() => validarConsultaDeReceita(sql, withCategory)).not.toThrow();

      const withoutCategory = RECEITA_WORDPRESS_CONTEUDO.tabelas({
        ...FIXED_REAL_ESTATE,
        categorias: [],
      });
      expect(() => validarConsultaDeReceita(sql, withoutCategory)).toThrow();
    });
  });

  describe("allowed tables and columns", () => {
    it("no mapped categories means posts and postmeta only", () => {
      const fixed = { ...FIXED_REAL_ESTATE, categorias: [] };
      expect(RECEITA_WORDPRESS_CONTEUDO.tabelas(fixed)).toEqual(["wp_posts", "wp_postmeta"]);
      expect(Object.keys(RECEITA_WORDPRESS_CONTEUDO.colunas(fixed))).toEqual([
        "wp_posts",
        "wp_postmeta",
      ]);
    });

    it("mapped categories include all three term tables", () => {
      const tables = RECEITA_WORDPRESS_CONTEUDO.tabelas(FIXED_REAL_ESTATE);
      expect(tables).toContain("wp_terms");
      expect(tables).toContain("wp_term_taxonomy");
      expect(tables).toContain("wp_term_relationships");
      const columns = RECEITA_WORDPRESS_CONTEUDO.colunas(FIXED_REAL_ESTATE);
      expect(columns["wp_terms"]).toContain("name");
      expect(columns["wp_terms"]).toContain("slug");
      expect(columns["wp_term_taxonomy"]).toContain("parent");
      expect(columns["wp_term_relationships"]).toContain("object_id");
    });

    it("table names include configurable site prefixes", () => {
      const fixedLocal = { ...FIXED_REAL_ESTATE, prefixo: "loja_" };
      expect(RECEITA_WORDPRESS_CONTEUDO.tabelas(fixedLocal)).toEqual([
        "loja_posts",
        "loja_postmeta",
        "loja_terms",
        "loja_term_taxonomy",
        "loja_term_relationships",
      ]);
    });
  });

  describe("photo guard", () => {
    it("no photos: no _thumbnail_id, attachment or imagem_url", () => {
      const { sql, valores: valuesLocal10 } = RECEITA_WORDPRESS_CONTEUDO.montar(
        FIXED_REAL_ESTATE,
        { filtros: { bairro: "centro", preco: 600000 }, limite: 5 },
        5,
      );
      expect(sql).not.toContain("_thumbnail_id");
      expect(sql).not.toContain("imagem_url");
      expect(sql).not.toContain("attachment");
      expect(valuesLocal10).not.toContain("_thumbnail_id");
      expect(valuesLocal10).not.toContain("attachment");
    });
  });

  describe("label-generated keys", () => {
    it("removes accents, lowercases and replaces spaces with underscores", () => {
      expect(chaveDoRotulo("Selling price")).toBe("selling_price");
      expect(chaveDoRotulo("Area")).toBe("area");
      expect(chaveDoRotulo("Quilometragem")).toBe("quilometragem");
    });

    it("digit-leading labels gain a letter prefix", () => {
      expect(chaveDoRotulo("2024")).toBe("c_2024");
    });

    it("duplicate labels produce distinct keys", () => {
      expect(chaveUnica("preco", ["preco"])).toBe("preco_2");
      expect(chaveUnica("preco", ["preco", "preco_2"])).toBe("preco_3");
      expect(chaveUnica("preco", ["outro"])).toBe("preco");
    });

    it("reserved output names count as used: Título becomes titulo_2", () => {
      expect(chaveUnica("titulo", [])).toBe("titulo_2");
      expect(chaveUnica("titulo", ["titulo_2"])).toBe("titulo_3");
      expect(chaveUnica("id", [])).toBe("id_2");
      expect(chaveUnica("link", [])).toBe("link_2");

      expect(chaveUnica("preco", [])).toBe("preco");
    });

    it("unconvertible labels yield empty keys and readable UI rejection", () => {
      expect(chaveDoRotulo("!!!")).toBe("");
      expect(chaveDoRotulo("   ")).toBe("");
      expect(chaveUnica(chaveDoRotulo("!!!"), [])).toBe("");
    });
  });

  describe("templates", () => {
    it("Real Estate template includes agency fields and categories", () => {
      expect(MODELO_IMOVEIS.campos.map((c) => c.chave)).toContain("preco");
      expect(MODELO_IMOVEIS.campos.map((c) => c.chave)).toContain("quartos");
      expect(MODELO_IMOVEIS.categorias.map((c) => c.chave)).toContain("bairro");
      expect(MODELO_IMOVEIS.categorias.find((c) => c.chave === "bairro")?.nivel).toBe("filho");
      expect(MODELO_IMOVEIS.categorias.find((c) => c.chave === "finalidade")?.filtro).toBe("igual");
      expect(MODELO_IMOVEIS.esconder?.meta_key).toBe("status_imovel");
      expect(MODELO_IMOVEIS.esconder?.valores).toEqual(["vendido", "alugado"]);
    });

    it("Blank template suggests no site-specific post type", () => {
      expect(MODELO_EM_BRANCO.post_type).toBe("");
      expect(MODELO_EM_BRANCO.campos).toHaveLength(0);
    });
  });
});
