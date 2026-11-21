/** O CAMPO "LISTA PESQUISÁVEL" (`searchable_select`) — issue #2521. */
import type { CustomFieldDef } from "@/lib/schemas/settings";

/** Uma opção como o `searchable_select` a lê — o espelho do `customFieldSchema`. */
export interface OpcaoPesquisavel {
  value: string;
  label: string;
  aliases?: string[];
}

/** O `type` que este módulo governa. */
export const TIPO_DA_LISTA_PESQUISAVEL = "searchable_select" as const;

/**
 * A chave de COMPARAÇÃO: minúsculas, sem acento, espaços colapsados e aparados.
 * `Maceió `, `MACEIO` e `maceio` viram o mesmo `maceio`;
 */
export function normalizarParaBusca(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Os termos normalizados pelos quais a opção casa: `value`, `label` e apelidos. */
function termosDaOpcao(opcao: OpcaoPesquisavel): string[] {
  const termos = [opcao.value, opcao.label, ...(opcao.aliases ?? [])]
    .map(normalizarParaBusca)
    .filter((t) => t.length > 0);
  return Array.from(new Set(termos));
}

/** As opções de um campo, já no tipo do módulo; campo sem lista devolve `[]`. */
export function opcoesDoCampo(campo: Pick<CustomFieldDef, "options">): OpcaoPesquisavel[] {
  return (campo.options ?? []).map((o) => ({
    value: o.value,
    label: o.label,
    ...(o.aliases === undefined ? {} : { aliases: o.aliases }),
  }));
}

/**
 * A BUSCA do autocompletar (critério "c"): devolve as opções alcançadas por
 * `termo`, sem caixa, acento nem espaço a mais.
 */
export function buscarOpcoes(
  opcoes: OpcaoPesquisavel[],
  termo: string,
  limite = 20,
): OpcaoPesquisavel[] {
  const alvo = normalizarParaBusca(termo);
  if (alvo.length === 0) return opcoes.slice(0, Math.max(0, limite));
  const prefixo: OpcaoPesquisavel[] = [];
  const contem: OpcaoPesquisavel[] = [];
  for (const opcao of opcoes) {
    const termos = termosDaOpcao(opcao);
    if (termos.some((t) => t.startsWith(alvo))) prefixo.push(opcao);
    else if (termos.some((t) => t.includes(alvo))) contem.push(opcao);
  }
  return [...prefixo, ...contem].slice(0, Math.max(0, limite));
}

/**
 * O `value` CANÔNICO da entrada (critério "a"): a opção que casa EXATAMENTE com
 * o que foi digitado/escolhido, por `value`, `label` ou apelido, ignorando caixa …
 */
export function valorCanonico(
  opcoes: OpcaoPesquisavel[],
  entrada: string,
): string | null {
  const alvo = normalizarParaBusca(entrada);
  if (alvo.length === 0) return null;
  const achada = opcoes.find((o) => termosDaOpcao(o).includes(alvo));
  return achada ? achada.value : null;
}

/** O veredito de uma escrita num campo — o que gravar, ou por que recusar. */
export type ResultadoDoValor =
  | { ok: true; valor: unknown }
  | { ok: false; motivo: "fora_da_lista" };

/** Ausente, `null` ou branco: nada a padronizar, e limpar nunca é recusado. */
function vazio(valor: unknown): boolean {
  return valor === undefined || valor === null || (typeof valor === "string" && valor.trim() === "");
}

/**
 * O veredito de UM item de uma escrita — a mesma régua do valor único, aplicada
 * item a item no modo múltiplo. Casa? `value` canônico.
 */
function valorDeUmItem(
  campo: Pick<CustomFieldDef, "options" | "allow_new">,
  item: unknown,
): ResultadoDoValor {
  if (typeof item !== "string") {
    // A lista é de STRINGS; um número/booleano/objeto não tem como casar com
    // opção nenhuma, então cai na mesma régua de "não casou".
    return campo.allow_new === true ? { ok: true, valor: item } : { ok: false, motivo: "fora_da_lista" };
  }
  const canonico = valorCanonico(opcoesDoCampo(campo), item);
  if (canonico !== null) return { ok: true, valor: canonico };
  return campo.allow_new === true
    ? { ok: true, valor: item.trim() }
    : { ok: false, motivo: "fora_da_lista" };
}

/** A RÉGUA de uma escrita num campo do funil (critério "b"). */
export function validarValorPesquisavel(
  campo: Pick<CustomFieldDef, "type" | "options" | "allow_new" | "multiple">,
  valor: unknown,
): ResultadoDoValor {
  if (campo.type !== TIPO_DA_LISTA_PESQUISAVEL) return { ok: true, valor };

  if (campo.multiple === true) {
    // Ausente/`null` e a lista vazia são "limpar": nunca recusados.
    if (valor === undefined || valor === null) return { ok: true, valor };
    if (Array.isArray(valor) && valor.length === 0) return { ok: true, valor: [] };
    // Um escalar num campo múltiplo é uma lista de UM — o mesmo valor único que
    // a ficha gravava antes de a pessoa escolher o segundo, normalizado.
    const itens = Array.isArray(valor) ? valor : [valor];
    const canonicos: unknown[] = [];
    for (const item of itens) {
      const r = valorDeUmItem(campo, item);
      if (!r.ok) return r;
      if (!canonicos.includes(r.valor)) canonicos.push(r.valor);
    }
    return { ok: true, valor: canonicos };
  }

  if (vazio(valor)) return { ok: true, valor };
  return valorDeUmItem(campo, valor);
}

/** IMPORTAR OPÇÕES EM LOTE (critério "d") — o CSV que a tela do funil aceita. */
export function importarOpcoesCsv(
  opcoesAtuais: OpcaoPesquisavel[],
  texto: string,
): { opcoes: OpcaoPesquisavel[]; adicionadas: OpcaoPesquisavel[]; ignoradas: string[] } {
  const vistos = new Set(opcoesAtuais.flatMap((o) => termosDaOpcao(o)));
  const adicionadas: OpcaoPesquisavel[] = [];
  const ignoradas: string[] = [];

  for (const linha of texto.split(/\r?\n/)) {
    const crua = linha.trim();
    if (crua.length === 0) continue;
    const colunas = crua.split(",").map((c) => c.trim());
    const value = colunas[0] ?? "";
    if (value.length === 0) continue;
    // Cabeçalho opcional (`value,label,aliases`): não é opção, é o rótulo das
    // colunas — pulado para o arquivo exportado poder ser reimportado.
    if (normalizarParaBusca(value) === "value") continue;

    const label = (colunas[1] ?? "").length > 0 ? colunas[1]! : value;
    const aliases = (colunas[2] ?? "")
      .split(";")
      .map((a) => a.trim())
      .filter((a) => a.length > 0);

    const nova: OpcaoPesquisavel = { value, label, ...(aliases.length > 0 ? { aliases } : {}) };
    // Basta UMA das grafias já conhecida para a opção ser a mesma — `value`
    // idêntico, ou o `label`/apelido batendo com o de uma opção existente.
    if (termosDaOpcao(nova).some((t) => vistos.has(t))) {
      ignoradas.push(value);
      continue;
    }
    for (const t of termosDaOpcao(nova)) vistos.add(t);
    adicionadas.push(nova);
  }

  return { opcoes: [...opcoesAtuais, ...adicionadas], adicionadas, ignoradas };
}

/** EXPORTAR AS OPÇÕES EM CSV (sugestão 3 da issue #3176). */
export function exportarOpcoesCsv(opcoes: OpcaoPesquisavel[]): string {
  const linhas = ["value,label,apelidos"];
  for (const opcao of opcoes) {
    linhas.push(`${opcao.value},${opcao.label},${(opcao.aliases ?? []).join(";")}`);
  }
  return `${linhas.join("\n")}\n`;
}

/** Os tipos de campo que guardam uma OPÇÃO da lista do funil. */
const TIPOS_COM_OPCOES = new Set<string>(["select", "multiselect", TIPO_DA_LISTA_PESQUISAVEL]);

/** O veredito de `canonizarValorDoCampo`: o que gravar, ou o item que não casou. */
export type ResultadoCanonico =
  | { ok: true; valor: unknown }
  | { ok: false; motivo: "fora_da_lista"; item: string };

/** A RÉGUA DA OPÇÃO PARA OS TRÊS TIPOS DE LISTA (#3508). */
export function canonizarValorDoCampo(
  def: Pick<CustomFieldDef, "type" | "options" | "allow_new" | "multiple">,
  bruto: unknown,
): ResultadoCanonico {
  if (!TIPOS_COM_OPCOES.has(def.type)) return { ok: true, valor: bruto };
  if (!def.options || def.options.length === 0) return { ok: true, valor: bruto };

  // Guarda uma LISTA: `multiselect` sempre, e a pesquisável quando `multiple`.
  const lista =
    def.type === "multiselect" ||
    (def.type === TIPO_DA_LISTA_PESQUISAVEL && def.multiple === true);
  // `allow_new` é da lista pesquisável; num `select`/`multiselect` a lista é
  // fechada, e a válvula do valor novo não vale (nem quando o jsonb a traz).
  const campo = {
    options: def.options,
    allow_new: def.type === TIPO_DA_LISTA_PESQUISAVEL && def.allow_new === true,
  };
  const opcoes = opcoesDoCampo(campo);

  const doItem = (item: unknown): ResultadoCanonico => {
    const r = valorDeUmItem(campo, item);
    return r.ok ? r : { ok: false, motivo: "fora_da_lista", item: String(item).trim() };
  };

  if (!lista) {
    if (vazio(bruto)) return { ok: true, valor: bruto };
    return doItem(bruto);
  }

  if (bruto === undefined || bruto === null) return { ok: true, valor: bruto };
  let itens: unknown[];
  if (Array.isArray(bruto)) itens = bruto;
  else if (typeof bruto === "string") {
    if (bruto.trim() === "") return { ok: true, valor: [] };
    // O texto inteiro é uma opção? Então a vírgula é do RÓTULO ("Rio de
    // Janeiro, RJ") e não separa nada.
    itens = valorCanonico(opcoes, bruto) !== null ? [bruto] : bruto.split(",");
  } else itens = [bruto];

  const canonicos: unknown[] = [];
  for (const item of itens) {
    if (typeof item === "string" && item.trim() === "") continue;
    const r = doItem(item);
    if (!r.ok) return r;
    if (!canonicos.includes(r.valor)) canonicos.push(r.valor);
  }
  return { ok: true, valor: canonicos };
}

/** Um campo do funil recusado pela régua de opção: `valor` é o item que não casou. */
export interface RecusaDeOpcao {
  campo: string;
  motivo: "fora_da_lista";
  valor: string;
}

/**
 * Aplica a régua a CADA chave de `campos` que tem definição, e devolve só o que
 * muda mais as recusas.
 */
export function canonizarCamposDoFunil(
  defs: ReadonlyArray<Pick<CustomFieldDef, "key" | "type" | "options" | "allow_new" | "multiple">>,
  campos: Record<string, unknown>,
): { mudados: Record<string, unknown>; recusas: RecusaDeOpcao[] } {
  const mudados: Record<string, unknown> = {};
  const recusas: RecusaDeOpcao[] = [];
  for (const def of defs) {
    if (!Object.prototype.hasOwnProperty.call(campos, def.key)) continue;
    const bruto = campos[def.key];
    const r = canonizarValorDoCampo(def, bruto);
    if (!r.ok) recusas.push({ campo: def.key, motivo: r.motivo, valor: r.item });
    else if (JSON.stringify(r.valor) !== JSON.stringify(bruto)) mudados[def.key] = r.valor;
  }
  return { mudados, recusas };
}
