import { MAXIMO_DE_FOTOS } from "@/lib/catalogo/fotos";
import { parseCsv } from "@/lib/contacts/csv";
import { precoParaCentavos } from "@/lib/schemas/produtos";

/** A FONTE DE CATÁLOGO SINCRONIZADA — o feed da revenda vira PLANO de rodada. */

export const FORMATOS_DO_FEED = ["json", "csv"] as const;
export type FormatoDoFeed = (typeof FORMATOS_DO_FEED)[number];

/** Os campos que o feed pode alimentar. `id_externo` é obrigatório em todo item. */
export const CAMPOS_DO_FEED = [
  "id_externo",
  "nome",
  "preco",
  "descricao",
  "fotos",
  "quantidade",
] as const;
export type CampoDoFeed = (typeof CAMPOS_DO_FEED)[number];

/**
 * Campo do produto → chave do item no feed. O que não estiver mapeado usa os
 * apelidos abaixo, que são os nomes que os feeds de revenda realmente usam (em …
 */
export type MapeamentoDoFeed = Partial<Record<CampoDoFeed, string>>;

const APELIDOS: Record<CampoDoFeed, readonly string[]> = {
  id_externo: [
    "id_externo",
    "id externo",
    "external_id",
    "external id",
    "externalid",
    "id",
    "codigo",
    "código",
    "sku",
    "ref",
    "referencia",
    "referência",
    "codigo externo",
  ],
  nome: ["nome", "name", "titulo", "título", "title", "produto", "product", "nombre", "producto"],
  preco: ["preco", "preço", "price", "valor", "precio", "preco de venda", "preco_cents", "price in cents"],
  descricao: ["descricao", "descrição", "description", "descripcion", "descripción"],
  fotos: [
    "fotos",
    "foto",
    "imagem",
    "imagens",
    "image",
    "images",
    "photo",
    "photos",
    "url da foto",
    "photo url",
    "urls das fotos",
    "photo urls",
    "url_da_foto",
  ],
  quantidade: ["quantidade", "estoque", "stock", "qty", "quantity", "cantidad", "existencias"],
};

/** O que já existe no catálogo da organização — o outro lado da comparação. */
export interface ProdutoDoCatalogo {
  id: string;
  id_externo: string | null;
  nome: string;
  descricao: string | null;
  preco_cents: number;
  fotos: readonly string[] | null;
  quantidade: number;
  ativo: boolean;
}

export interface ProdutoParaCriar {
  id_externo: string;
  /** `codigo` é a identidade da tabela (`organization_id, codigo`), derivada do id externo. */
  codigo: string;
  nome: string;
  descricao: string | null;
  preco_cents: number;
  /** URLs a baixar — `null` = o feed não falou de foto. */
  fotos: string[] | null;
  quantidade: number | null;
}

export interface CamposDoProduto {
  nome?: string;
  descricao?: string;
  preco_cents?: number;
  /** URLs a baixar e substituir, na ordem — só quando o feed trouxe foto. */
  fotos?: string[];
  quantidade?: number;
}

export interface ProdutoParaAtualizar {
  id: string;
  id_externo: string;
  campos: CamposDoProduto;
  /** Os nomes dos campos que mudaram — é o que a resposta mostra por item. */
  mudou: string[];
}

export interface ProdutoParaDesativar {
  id: string;
  id_externo: string;
  nome: string;
}

export interface ErroDoItem {
  /** O id externo quando existe; `#3` (posição no feed) quando é o que falta. */
  referencia: string;
  motivo: string;
}

export interface PlanoDaRodada {
  criar: ProdutoParaCriar[];
  atualizar: ProdutoParaAtualizar[];
  desativar: ProdutoParaDesativar[];
  inalterados: number;
  errosPorItem: ErroDoItem[];
  /**
   * A rodada INTEIRA recusada pelas travas da desativação (feed sem nenhum item
   * reconhecível, ou que desativaria mais da metade do que veio desta fonte). …
   */
  recusa: string | null;
}

/**
 * O TETO PROPORCIONAL: uma leitura que desativaria MAIS DA METADE dos produtos
 * ativos vindos desta fonte é recusada inteira.
 */
export const MINIMO_PARA_O_TETO = 10;

export interface ResumoDoPlano {
  criar: number;
  atualizar: number;
  desativar: number;
  inalterados: number;
  erros: number;
}

export function resumoDoPlano(plano: PlanoDaRodada): ResumoDoPlano {
  return {
    criar: plano.criar.length,
    atualizar: plano.atualizar.length,
    desativar: plano.desativar.length,
    inalterados: plano.inalterados,
    erros: plano.errosPorItem.length,
  };
}

type Tradutor = (texto: string) => string;
const semTraducao: Tradutor = (texto) => texto;

/** NFD sem acento, caixa baixa, separador único: "ID Externo" = "id_externo". */
function normalizarChave(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function campoDaChave(chave: string, mapeamento: MapeamentoDoFeed): CampoDoFeed | null {
  const alvo = normalizarChave(chave);
  for (const campo of CAMPOS_DO_FEED) {
    const explicito = mapeamento[campo];
    if (explicito !== undefined) {
      if (normalizarChave(explicito) === alvo) return campo;
      continue;
    }
    if (APELIDOS[campo].some((apelido) => normalizarChave(apelido) === alvo)) return campo;
  }
  return null;
}

/** Texto de célula/item: espaços colapsados e sem sobra nas pontas. */
function textoNormalizado(valor: unknown): string {
  if (valor === null || valor === undefined) return "";
  if (typeof valor === "object") return "";
  return String(valor).replace(/\s+/g, " ").trim();
}

/** A chave de casamento: o id externo não diferencia maiúsculas, como o `codigo` da planilha. */
export function chaveDoIdExterno(id: string): string {
  return id.trim().toLowerCase();
}

/**
 * O código do produto, derivado do id externo — `catalog_products.codigo` é
 * `text` sem teto, mas o resto do sistema (schema da API, planilha) trata 60 …
 */
const LIMITE_DO_CODIGO = 60;

function assinaturaDoTexto(texto: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i += 1) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function codigoDoIdExterno(id: string): string {
  const base = id.replace(/\s+/g, " ").trim();
  if (base.length <= LIMITE_DO_CODIGO) return base;
  const corte = base.slice(0, LIMITE_DO_CODIGO - 9).trimEnd();
  return `${corte}-${assinaturaDoTexto(base)}`;
}

/** Os esquemas que o servidor consegue baixar. `data:`/`file:` morreriam longe do item. */
const ESQUEMAS_DE_FOTO = new Set(["http:", "https:"]);

/** As fotos do item, na ordem — ou a recusa do item. */
function fotosDoItem(
  valor: unknown,
  t: Tradutor,
): { ok: true; fotos: string[] | null } | { ok: false; motivo: string } {
  const brutas = Array.isArray(valor)
    ? valor.map((v) => textoNormalizado(v))
    : textoNormalizado(valor).split("|").map((v) => v.trim());
  const urls = brutas.filter((u) => u !== "");
  if (urls.length === 0) return { ok: true, fotos: null };

  if (urls.length > MAXIMO_DE_FOTOS) {
    return {
      ok: false,
      motivo: t("the item has {quantidade} photos — the product accepts up to {limite}")
        .replace("{quantidade}", String(urls.length))
        .replaceAll("{limite}", String(MAXIMO_DE_FOTOS)),
    };
  }

  for (const url of urls) {
    let parsed: URL | null = null;
    try {
      parsed = new URL(url);
    } catch {
      parsed = null;
    }
    if (!parsed || !ESQUEMAS_DE_FOTO.has(parsed.protocol) || parsed.hostname === "") {
      return {
        ok: false,
        motivo: t('photo not recognized ("{url}") — use the full address, starting with http:// or https://').replace(
          "{url}",
          () => url,
        ),
      };
    }
  }
  return { ok: true, fotos: urls };
}

/** Quantidade inteira não negativa; célula vazia = "o feed não falou de estoque". */
function quantidadeDoItem(valor: unknown): { ok: true; quantidade: number | null } | { ok: false } {
  const texto = textoNormalizado(valor);
  if (texto === "") return { ok: true, quantidade: null };
  if (!/^(?:\d+|\d{1,3}([., \u00a0])\d{3}(?:\1\d{3})*)$/.test(texto)) return { ok: false };
  const numero = Number(texto.replace(/[., \u00a0]/g, ""));
  if (!Number.isInteger(numero) || numero < 0 || numero > 2_147_483_647) return { ok: false };
  return { ok: true, quantidade: numero };
}

export type LeituraDoFeed =
  | { ok: true; registros: Record<string, unknown>[]; formato: FormatoDoFeed }
  | { ok: false; motivo: string };

/** As chaves do envelope que os feeds usam quando o topo não é a lista. */
const ENVELOPES = ["itens", "items", "produtos", "products", "data"];

/** O TEXTO do feed vira registros — e nada mais. */
export function lerFeed(conteudo: string, formato: FormatoDoFeed): LeituraDoFeed {
  const texto = conteudo.replace(/^\uFEFF/, "").trim();
  if (texto === "") return { ok: false, motivo: "The feed is empty." };

  if (formato === "json") {
    let corpo: unknown;
    try {
      corpo = JSON.parse(texto);
    } catch {
      return { ok: false, motivo: "The feed isn't valid JSON." };
    }
    if (Array.isArray(corpo)) return { ok: true, registros: corpo as Record<string, unknown>[], formato };
    if (corpo !== null && typeof corpo === "object") {
      const envelope = corpo as Record<string, unknown>;
      for (const chave of ENVELOPES) {
        const lista = envelope[chave];
        if (Array.isArray(lista)) {
          return { ok: true, registros: lista as Record<string, unknown>[], formato };
        }
      }
    }
    return {
      ok: false,
      motivo: "The feed's JSON must be a list of items (or bring `itens`/`produtos` as a list).",
    };
  }

  const linhas = parseCsv(texto).filter((linha) => linha.some((celula) => celula.trim() !== ""));
  if (linhas.length === 0) return { ok: false, motivo: "The feed is empty." };
  if (linhas.length === 1) return { ok: false, motivo: "The feed's CSV only has the header." };

  const cabecalho = linhas[0]!;
  const registros: Record<string, unknown>[] = [];
  for (let i = 1; i < linhas.length; i += 1) {
    const linha = linhas[i]!;
    const registro: Record<string, unknown> = {};
    cabecalho.forEach((titulo, coluna) => {
      const chave = titulo.trim();
      if (chave !== "") registro[chave] = linha[coluna] ?? "";
    });
    registros.push(registro);
  }
  return { ok: true, registros, formato };
}

interface OpcoesDoPlano {
  existentes: readonly ProdutoDoCatalogo[];
  mapeamento?: MapeamentoDoFeed;
  t?: Tradutor;
}

/** REGISTROS + o que já existe ⇒ o plano da rodada. */
export function planejarRodada(registros: readonly unknown[], opcoes: OpcoesDoPlano): PlanoDaRodada {
  const t = opcoes.t ?? semTraducao;
  const mapeamento = opcoes.mapeamento ?? {};

  const porChave = new Map<string, ProdutoDoCatalogo>();
  for (const produto of opcoes.existentes) {
    if (produto.id_externo === null) continue;
    porChave.set(chaveDoIdExterno(produto.id_externo), produto);
  }

  const plano: PlanoDaRodada = { criar: [], atualizar: [], desativar: [], inalterados: 0, errosPorItem: [], recusa: null };
  /**
   * Todo id que o feed TROUXE, mesmo o do item recusado por preço ilegível: o
   * produto continua no feed, então desativá-lo seria mentir sobre o estoque.
   */
  const vistosNoFeed = new Set<string>();

  registros.forEach((registro, indice) => {
    const posicao = `#${indice + 1}`;
    if (registro === null || typeof registro !== "object" || Array.isArray(registro)) {
      plano.errosPorItem.push({ referencia: posicao, motivo: t("the feed item isn't an object") });
      return;
    }

    const campos = new Map<CampoDoFeed, unknown>();
    for (const [chave, valor] of Object.entries(registro as Record<string, unknown>)) {
      const campo = campoDaChave(chave, mapeamento);
      // A PRIMEIRA coluna que casa vale: duas colunas no mesmo posto é feed
      // torto, e escolher a última faria a resposta depender da ordem das chaves.
      if (campo && !campos.has(campo)) campos.set(campo, valor);
    }

    const idExterno = textoNormalizado(campos.get("id_externo"));
    if (idExterno === "") {
      plano.errosPorItem.push({
        referencia: posicao,
        motivo: t("item without an external id — the feed needs an identifier column"),
      });
      return;
    }

    const chave = chaveDoIdExterno(idExterno);
    if (vistosNoFeed.has(chave)) {
      plano.errosPorItem.push({
        referencia: idExterno,
        motivo: t('external id repeated in the feed ("{id}") — only the first one counts').replace("{id}", () => idExterno),
      });
      return;
    }
    vistosNoFeed.add(chave);

    const nome = textoNormalizado(campos.get("nome"));
    if (nome === "") {
      plano.errosPorItem.push({ referencia: idExterno, motivo: t("item without a product name") });
      return;
    }

    const precoBruto = textoNormalizado(campos.get("preco"));
    const preco_cents = precoParaCentavos(precoBruto);
    if (preco_cents === null) {
      plano.errosPorItem.push({
        referencia: idExterno,
        motivo: t('price not recognized ("{valor}") — write it like this: 5.499,00').replace("{valor}", () => precoBruto),
      });
      return;
    }

    const fotos = fotosDoItem(campos.get("fotos"), t);
    if (!fotos.ok) {
      plano.errosPorItem.push({ referencia: idExterno, motivo: fotos.motivo });
      return;
    }

    const quantidade = quantidadeDoItem(campos.get("quantidade"));
    if (!quantidade.ok) {
      plano.errosPorItem.push({
        referencia: idExterno,
        motivo: t('invalid quantity ("{valor}") — use a whole number').replace(
          "{valor}",
          () => textoNormalizado(campos.get("quantidade")),
        ),
      });
      return;
    }

    const descricao = textoNormalizado(campos.get("descricao"));
    const atual = porChave.get(chave);

    if (!atual) {
      plano.criar.push({
        id_externo: idExterno,
        codigo: codigoDoIdExterno(idExterno),
        nome,
        descricao: descricao === "" ? null : descricao,
        preco_cents,
        fotos: fotos.fotos,
        quantidade: quantidade.quantidade,
      });
      return;
    }

    // Preço já está em centavos; foto é comparada com a ordem (a primeira é a
    // capa); descrição vazia no feed não apaga a que a tela escreveu.
    const camposNovos: CamposDoProduto = {};
    const mudou: string[] = [];

    if (atual.nome !== nome) {
      camposNovos.nome = nome;
      mudou.push("nome");
    }
    if (descricao !== "" && (atual.descricao ?? "") !== descricao) {
      camposNovos.descricao = descricao;
      mudou.push("descricao");
    }
    if (atual.preco_cents !== preco_cents) {
      camposNovos.preco_cents = preco_cents;
      mudou.push("preco_cents");
    }
    if (fotos.fotos !== null) {
      const atuais = atual.fotos ?? [];
      const iguais = atuais.length === fotos.fotos.length && atuais.every((foto, i) => foto === fotos.fotos![i]);
      if (!iguais) {
        camposNovos.fotos = fotos.fotos;
        mudou.push("fotos");
      }
    }
    if (quantidade.quantidade !== null && atual.quantidade !== quantidade.quantidade) {
      camposNovos.quantidade = quantidade.quantidade;
      mudou.push("quantidade");
    }

    /** Produto que VOLTOU ao feed: reativar é parte de "atualizar". */
    const reativar = atual.ativo === false;
    if (reativar) mudou.push("ativo");

    if (mudou.length === 0) {
      plano.inalterados += 1;
      return;
    }

    plano.atualizar.push({
      id: atual.id,
      id_externo: idExterno,
      campos: camposNovos,
      mudou,
    });

  });

  // Só o que é DESTA fonte e está ATIVO: produto manual (`id_externo` nulo) não
  // é do feed, e o que já está desativado não tem o que desativar de novo.
  const ativos = [...porChave.values()].filter((produto) => produto.ativo);
  if (vistosNoFeed.size === 0) {
    if (ativos.length > 0) {
      plano.recusa = t("the feed didn't bring any recognizable item — no product was deactivated");
    }
    return plano;
  }
  for (const produto of ativos) {
    if (vistosNoFeed.has(chaveDoIdExterno(produto.id_externo!))) continue;
    plano.desativar.push({ id: produto.id, id_externo: produto.id_externo!, nome: produto.nome });
  }
  if (ativos.length >= MINIMO_PARA_O_TETO && plano.desativar.length * 2 > ativos.length) {
    plano.recusa = t(
      "the feed would deactivate {quantidade} of {total} active products, more than half — nothing was applied. Check the feed; to discontinue those products, deactivate them on the Products screen",
    )
      .replace("{quantidade}", String(plano.desativar.length))
      .replace("{total}", String(ativos.length));
    plano.desativar = [];
  }

  return plano;
}

export type ResultadoDoPlanejamento = { ok: true; plano: PlanoDaRodada } | { ok: false; motivo: string };

/** O atalho da rota e do cron: texto do feed direto para o plano. */
export function planejarFeed(
  entrada: { conteudo: string; formato: FormatoDoFeed } & OpcoesDoPlano,
): ResultadoDoPlanejamento {
  const leitura = lerFeed(entrada.conteudo, entrada.formato);
  if (!leitura.ok) return { ok: false, motivo: leitura.motivo };
  return {
    ok: true,
    plano: planejarRodada(leitura.registros, {
      existentes: entrada.existentes,
      mapeamento: entrada.mapeamento,
      t: entrada.t,
    }),
  };
}
