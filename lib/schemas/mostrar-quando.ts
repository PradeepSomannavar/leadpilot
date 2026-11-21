/**
 * MOSTRAR QUANDO — a condição que um campo personalizado declara sobre outro
 * (issue #2728): "mostrar o campo X só quando o campo Y = valor".
 */
import { z } from "zod";

/** Os operadores da issue #2728 — e o único vocabulário que o editor oferece. */
export const OPERADORES_DE_MOSTRA = ["igual", "contem", "maior_que"] as const;
export type OperadorDeMostra = (typeof OPERADORES_DE_MOSTRA)[number];

/**
 * Os modos da lista de condições (#4041): "qualquer uma delas" (OU, o padrão) e
 * "todas elas" (E).
 */
export const MODOS_DE_CONDICAO = ["qualquer", "todas"] as const;
export type ModoDeCondicao = (typeof MODOS_DE_CONDICAO)[number];

/** O teto da lista: acima disto a tela não é conferível a olho. */
export const MAXIMO_DE_CONDICOES = 20;

/** O valor que a condição espera: texto ("Outro"), número (`criancas > 2`) ou booleano. */
export type ValorDaCondicao = string | number | boolean;

/** UMA condição, nos dois formatos graváveis que ela pode chegar: */
export interface CondicaoDeMostra {
  /** A chave do OUTRO campo — o que manda na condição. */
  campo: string;
  /** Forma par (a que o editor escreve). */
  operador?: OperadorDeMostra;
  valor?: ValorDaCondicao;
  /** Forma da issue: o operador é a chave. */
  igual?: ValorDaCondicao;
  contem?: ValorDaCondicao;
  maior_que?: ValorDaCondicao;
}

/** A LISTA de condições (#4041) — o OU (e, quando o dono do funil escolher, o E). */
export interface ListaDeCondicoes {
  modo?: ModoDeCondicao;
  condicoes: CondicaoDeMostra[];
}

/** O que `CustomFieldDef.mostrar_quando` carrega: uma condição OU uma lista. */
export type MostrarQuando = CondicaoDeMostra | ListaDeCondicoes;

/**
 * O valor que a condição espera — e em branco não é valor: é a metade de uma
 * condição que ainda não terminou de ser montada, e ela não grava.
 */
const valorDaCondicao = z.union([
  z
    .string()
    .max(200)
    .refine((s) => s.trim().length > 0, { message: "The condition's value can't be empty" }),
  z.number().refine(Number.isFinite, { message: "Invalid number in the condition" }),
  z.boolean(),
]);

/**
 * A condição ÚNICA, no formato gravável — e exportada porque a tela precisa
 * conferir UMA condição de cada vez:
 */
export const condicaoDeMostraSchema = z
  .object({
    campo: z.string().min(1).max(80),
    operador: z.enum(OPERADORES_DE_MOSTRA).optional(),
    valor: valorDaCondicao.optional(),
    igual: valorDaCondicao.optional(),
    contem: valorDaCondicao.optional(),
    maior_que: valorDaCondicao.optional(),
  })
  .superRefine((condicao, ctx) => {
    const emChave = OPERADORES_DE_MOSTRA.filter((op) => condicao[op] !== undefined);
    if (condicao.operador !== undefined && condicao.valor === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["valor"],
        message: "The condition needs a value next to the operator",
      });
      return;
    }
    if (emChave.length === 0 && condicao.operador === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["operador"],
        message: "The condition needs an operator: igual, contem or maior_que",
      });
    }
  });

/**
 * A LISTA de condições (#4041). Lista VAZIA é recusada: `[]` casaria com nada
 * no modo `qualquer` e com tudo no `todas` — os dois resultados escondem ou …
 */
export const listaDeCondicoesSchema = z.object({
  modo: z.enum(MODOS_DE_CONDICAO).optional(),
  condicoes: z.array(condicaoDeMostraSchema).min(1).max(MAXIMO_DE_CONDICOES),
});

/**
 * O que se GRAVA em `mostrar_quando`: a condição única de sempre (o JSON de
 * todo funil que já existe) ou a lista (#4041).
 */
export const mostrarQuandoSchema: z.ZodType<MostrarQuando> = z.union([
  condicaoDeMostraSchema,
  listaDeCondicoesSchema,
]);

/** Os valores gravados do registro — `custom_fields` é jsonb livre. */
type Valores = Record<string, unknown> | null | undefined;

interface CondicaoLida {
  campo: string;
  operador: OperadorDeMostra;
  valor: unknown;
}

interface ListaLida {
  modo: ModoDeCondicao;
  condicoes: CondicaoLida[];
}

/** `undefined`/`null`/branco/array vazio são ausência; `false` e `0` são resposta. */
function presente(valor: unknown): boolean {
  if (valor === undefined || valor === null) return false;
  if (typeof valor === "string") return valor.trim().length > 0;
  if (Array.isArray(valor)) return valor.length > 0;
  return true;
}

/** Caixa e acento não decidem se a condição casa: "Outro" e "OUTRO" são o mesmo texto. */
function normalizar(valor: unknown): string {
  if (valor === null || valor === undefined) return "";
  return String(valor)
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** O número que o valor representa, ou `null`. */
function numeroSePossivel(valor: unknown): number | null {
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
  if (typeof valor === "string" && /^-?\d+([.,]\d+)?$/.test(valor.trim())) {
    const n = Number(valor.trim().replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Lê a condição em QUALQUER um dos dois formatos; ilegível devolve `null`. */
function condicaoDe(bruta: unknown): CondicaoLida | null {
  if (!bruta || typeof bruta !== "object" || Array.isArray(bruta)) return null;
  const crua = bruta as Record<string, unknown>;
  const campo = typeof crua.campo === "string" ? crua.campo.trim() : "";
  if (campo.length === 0) return null;

  if (
    typeof crua.operador === "string" &&
    (OPERADORES_DE_MOSTRA as readonly string[]).includes(crua.operador) &&
    presente(crua.valor)
  ) {
    return { campo, operador: crua.operador as OperadorDeMostra, valor: crua.valor };
  }

  for (const operador of OPERADORES_DE_MOSTRA) {
    const valor = crua[operador];
    if (presente(valor)) return { campo, operador, valor };
  }
  return null;
}

/**
 * A LEITURA da condição gravada, já como lista — a condição única vira uma
 * lista de um item, e é isso que faz o JSON antigo valer sem conversão.
 */
function leituraDe(bruta: unknown): ListaLida | null {
  if (!bruta || typeof bruta !== "object" || Array.isArray(bruta)) return null;
  const crua = bruta as Record<string, unknown>;

  if (Array.isArray(crua.condicoes)) {
    const condicoes: CondicaoLida[] = [];
    for (const item of crua.condicoes) {
      const lida = condicaoDe(item);
      // Um item ilegível contamina a lista: sem ele não dá para saber se o OU
      // estava satisfeito, e chutar "satisfeito" esconderia dado por lixo.
      if (!lida) return null;
      condicoes.push(lida);
    }
    if (condicoes.length === 0) return null;
    return { modo: crua.modo === "todas" ? "todas" : "qualquer", condicoes };
  }

  const unica = condicaoDe(bruta);
  if (!unica) return null;
  return { modo: "qualquer", condicoes: [unica] };
}

function testa(condicao: CondicaoLida, gravado: unknown): boolean {
  const { operador, valor } = condicao;

  if (operador === "maior_que") {
    const a = numeroSePossivel(gravado);
    const b = numeroSePossivel(valor);
    if (a !== null && b !== null) return a > b;
    // Data `AAAA-MM-DD` não é número, e se ordena pelo texto — a mesma
    // leitura que um `<input type="date">` já entrega.
    if (typeof gravado === "string" && typeof valor === "string") return gravado > valor;
    return false;
  }

  if (Array.isArray(gravado)) {
    // Multiselect: para os DOIS operadores a pergunta é "a lista tem este item?".
    return gravado.some((item) => normalizar(item) === normalizar(valor));
  }

  if (operador === "igual") {
    const a = numeroSePossivel(gravado);
    const b = numeroSePossivel(valor);
    if (a !== null && b !== null) return a === b;
    return normalizar(gravado) === normalizar(valor);
  }

  // `contem`: o texto gravado contém o esperado.
  return normalizar(gravado).includes(normalizar(valor));
}

/** Uma condição já lida contra os valores gravados: valor ausente não casa. */
function casa(condicao: CondicaoLida, valores: Valores): boolean {
  const gravado = (valores ?? {})[condicao.campo];
  if (!presente(gravado)) return false;
  return testa(condicao, gravado);
}

/**
 * A CONDIÇÃO CASOU? — a metade de baixo de `campoVisivel` (#2728) e a pergunta
 * da OBRIGATORIEDADE condicional (#3036):
 */
export function condicaoCasa(bruta: unknown, valores: Valores): boolean {
  const lida = leituraDe(bruta);
  if (!lida) return false;
  return lida.modo === "todas"
    ? lida.condicoes.every((condicao) => casa(condicao, valores))
    : lida.condicoes.some((condicao) => casa(condicao, valores));
}

/** O campo aparece? — a pergunta única de quem renderiza. */
export function campoVisivel(bruta: unknown, valores: Valores): boolean {
  // Sem condição (ou condição ilegível) = mostrar: o funil de sempre, byte a byte.
  if (!leituraDe(bruta)) return true;
  return condicaoCasa(bruta, valores);
}

/**
 * As condições DECLARADAS de um campo, na forma par e em lista — é o que o
 * editor precisa para desenhar uma linha por condição.
 */
export function condicoesDeclaradas(bruta: unknown): CondicaoDeMostra[] {
  if (!bruta || typeof bruta !== "object" || Array.isArray(bruta)) return [];
  const crua = bruta as Record<string, unknown>;
  const itens = Array.isArray(crua.condicoes) ? crua.condicoes : [bruta];
  const deLista = Array.isArray(crua.condicoes);
  const linhas: CondicaoDeMostra[] = [];

  for (const item of itens) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const declarada = item as Record<string, unknown>;
    const campo = typeof declarada.campo === "string" ? declarada.campo.trim() : "";
    const emChave = OPERADORES_DE_MOSTRA.find((op) => declarada[op] !== undefined);
    // `{}` (ou um objeto sem campo e sem operador) não é condição nenhuma: é o
    // resto de uma condição apagada, e não vira linha na tela.
    if (!deLista && campo.length === 0 && !emChave && declarada.operador === undefined) continue;
    const operador: OperadorDeMostra = (OPERADORES_DE_MOSTRA as readonly string[]).includes(
      String(declarada.operador),
    )
      ? (declarada.operador as OperadorDeMostra)
      : (emChave ?? "igual");
    const bruto = declarada.operador !== undefined ? declarada.valor : declarada[operador];
    const valor =
      typeof bruto === "string" || typeof bruto === "number" || typeof bruto === "boolean"
        ? bruto
        : undefined;
    linhas.push({ campo, operador, ...(valor !== undefined ? { valor } : {}) });
  }

  return linhas;
}

/** O modo declarado — `todas` só quando está escrito; o resto é `qualquer`. */
export function modoDeclarado(bruta: unknown): ModoDeCondicao {
  if (!bruta || typeof bruta !== "object" || Array.isArray(bruta)) return "qualquer";
  return (bruta as Record<string, unknown>).modo === "todas" ? "todas" : "qualquer";
}

/**
 * Os campos que a tela renderiza ESTA vez — e a ÚNICA régua de quem aparece,
 * para a tela (`CustomFieldsEditor`) e para o servidor (`validaCamposExigidos`).
 */
export function camposVisiveis<T extends { key: string; mostrar_quando?: unknown }>(
  campos: readonly T[],
  valores: Valores,
): T[] {
  const porChave = new Map(campos.map((campo) => [campo.key, campo]));

  /** Seguindo QUAISQUER dos campos que mandam, a cadeia volta a este campo? */
  const emLaco = (campo: T): boolean => {
    const vistos = new Set<string>();
    const pilha: T[] = [campo];
    while (pilha.length > 0) {
      const atual = pilha.pop();
      if (!atual) break;
      const lida = leituraDe(atual.mostrar_quando);
      if (!lida) continue;
      for (const condicao of lida.condicoes) {
        if (condicao.campo === campo.key) return true;
        if (vistos.has(condicao.campo)) continue;
        vistos.add(condicao.campo);
        const quemManda = porChave.get(condicao.campo);
        if (quemManda) pilha.push(quemManda);
      }
    }
    return false;
  };

  const visivel = (campo: T): boolean => {
    const lida = leituraDe(campo.mostrar_quando);
    if (!lida) return true;
    // Sem laço, a recursão termina: a cadeia acaba num campo sem condição, num
    // campo que manda inexistente ou num membro de laço (que responde `true`).
    if (emLaco(campo)) return true;
    const respostas = lida.condicoes.map((condicao) => {
      const quemManda = porChave.get(condicao.campo);
      // Condição apontando para campo que não existe é ilegível:
      if (!quemManda) return true;
      return visivel(quemManda) && casa(condicao, valores);
    });
    return lida.modo === "todas" ? respostas.every(Boolean) : respostas.some(Boolean);
  };

  return campos.filter(visivel);
}

