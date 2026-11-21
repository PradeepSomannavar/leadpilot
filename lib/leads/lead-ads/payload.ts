/** O LEAD DO FORMULÁRIO INSTANTÂNEO DA META — leitura PURA do que a Meta entrega. */
import { normalizePhoneBR } from "@/lib/channels/phone-variants";

/** Uma resposta do formulário, como a Meta manda: rótulo técnico + valores. */
interface CampoDoFormulario {
  name?: unknown;
  values?: unknown;
}

/** O `value` de um `changes[]` de leadgen, com o que a Meta documenta. */
interface ValorDoLeadgen {
  leadgen_id?: unknown;
  page_id?: unknown;
  form_id?: unknown;
  ad_id?: unknown;
  adgroup_id?: unknown;
  campaign_id?: unknown;
  created_time?: unknown;
  field_data?: unknown;
}

export interface RespostaDoFormulario {
  /** O `name` do campo — a chave estável que a Meta usa, não o rótulo da tela. */
  campo: string;
  valor: string;
}

export interface LeadDoFormulario {
  /** `leadgen_id`: a identidade da ENTREGA deste lead (idempotência por ele). */
  leadgenId: string;
  pageId: string | null;
  formId: string | null;
  adId: string | null;
  campaignId: string | null;
  /** `value.created_time`, em segundos (epoch) — quando a pessoa preencheu. */
  criadoEm: number | null;
  /** `entry[].time`, em segundos (epoch) — o instante do SINAL (janela da porta). */
  entradaEm: number | null;
  nome: string | null;
  /** E.164 canônico (`+55…`), ou `null` se a régua não reconheceu o número. */
  telefone: string | null;
  email: string | null;
  /** Todas as respostas, na ordem em que o formulário as trouxe. */
  respostas: RespostaDoFormulario[];
  /** As mesmas respostas em mapa, para `custom_fields` do negócio. */
  campos: Record<string, string>;
}

/** Por que um `changes[]` de leadgen não virou lead. Nunca é silêncio. */
export type MotivoDoDescarte = "sem_leadgen_id";

export interface LeadDescartado {
  leadgenId: string | null;
  motivo: MotivoDoDescarte;
}

export type LeituraDoLeadAds =
  | { ok: false; motivo: "json_invalido" }
  | { ok: true; leads: LeadDoFormulario[]; descartados: LeadDescartado[] };

/** Os nomes de campo que carregam a IDENTIDADE da pessoa. */
const CAMPOS_DE_NOME = ["full_name", "nome_completo", "nome", "name"] as const;
const CAMPOS_DE_TELEFONE = [
  "phone_number",
  "telefone",
  "telefone_celular",
  "celular",
  "whatsapp",
  "phone",
] as const;
const CAMPOS_DE_EMAIL = ["email", "e_mail", "email_address", "correio_eletronico"] as const;

/** Chave comparável: sem acento, sem caixa, sem espaço nem pontuação. */
function chaveCanonica(bruto: string): string {
  return bruto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function texto(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() !== "" ? valor.trim() : null;
}

function segundos(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) && valor > 0
    ? Math.trunc(valor)
    : null;
}

/** Os valores de um campo, como texto. */
function valoresDoCampo(campo: CampoDoFormulario): string[] {
  const bruto = campo.values;
  if (!Array.isArray(bruto)) return [];
  const saida: string[] = [];
  for (const item of bruto) {
    const valor = texto(item);
    if (valor !== null) saida.push(valor);
  }
  return saida;
}

function campoDoFormulario(bruto: unknown): CampoDoFormulario | null {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return null;
  const nome = texto((bruto as CampoDoFormulario).name);
  const temValores = Array.isArray((bruto as CampoDoFormulario).values);
  return nome !== null && temValores ? (bruto as CampoDoFormulario) : null;
}

/** O primeiro campo cuja chave canônica casa com a lista — a ordem manda. */
function primeiroCampo(
  respostas: RespostaDoFormulario[],
  aliases: readonly string[],
): RespostaDoFormulario | null {
  for (const alias of aliases) {
    const achado = respostas.find((r) => r.campo === alias);
    if (achado) return achado;
  }
  return null;
}

/**
 * `first_name` + `last_name` — o par que a Meta usa quando o formulário pede os
 * dois em campos separados (é o padrão de formulário criado no Gerenciador).
 */
function nomeEmDuasPartes(respostas: RespostaDoFormulario[]): string | null {
  const primeiro = primeiroCampo(respostas, ["first_name", "nome"]);
  const ultimo = primeiroCampo(respostas, ["last_name", "sobrenome"]);
  const partes = [primeiro?.valor, ultimo?.valor].filter((p): p is string => Boolean(p));
  return partes.length > 0 ? partes.join(" ") : null;
}

/** Um `value` de leadgen vira lead — ou vira um DESCARTE nomeado. */
/** As respostas de um `field_data` na forma normalizada `{ campo, valor }`. */
export function respostasDoFieldData(bruto: unknown): RespostaDoFormulario[] {
  const lista = Array.isArray(bruto) ? bruto : [];
  const respostas: RespostaDoFormulario[] = [];
  for (const item of lista) {
    const campo = campoDoFormulario(item);
    if (!campo) continue;
    const chave = chaveCanonica(campo.name as string);
    if (chave === "") continue;
    const valores = valoresDoCampo(campo);
    if (valores.length === 0) continue;
    respostas.push({ campo: chave, valor: valores.join(", ") });
  }
  return respostas;
}

/** O lead COM a identidade tirada das respostas. */
export function leadComRespostas(
  base: LeadDoFormulario,
  respostas: RespostaDoFormulario[],
): LeadDoFormulario {
  const doNome = primeiroCampo(respostas, CAMPOS_DE_NOME);
  const doTelefone = primeiroCampo(respostas, CAMPOS_DE_TELEFONE);
  const doEmail = primeiroCampo(respostas, CAMPOS_DE_EMAIL);

  // Identidade sai das respostas para o cadastro; o que sobra continua sendo
  // resposta do formulário e vai para `custom_fields`.
  const consumidos = new Set(
    [doNome?.campo, doTelefone?.campo, doEmail?.campo].filter((c): c is string => Boolean(c)),
  );
  const campos: Record<string, string> = {};
  for (const resposta of respostas) {
    if (consumidos.has(resposta.campo)) continue;
    campos[resposta.campo] = resposta.valor;
  }

  const nome = (doNome?.valor ?? nomeEmDuasPartes(respostas))?.slice(0, 200) ?? null;
  const email = doEmail?.valor.slice(0, 320) ?? null;

  return {
    ...base,
    respostas,
    campos,
    nome: nome !== null && nome.trim() !== "" ? nome : null,
    // Sem número reconhecível o contato nasce sem telefone — o que NÃO pode
    // acontecer é o número cru entrar na coluna, que tem CHECK de E.164 e …
    telefone: normalizePhoneBR(doTelefone?.valor),
    email: email !== null && email.trim() !== "" ? email : null,
  };
}

/** Um `value` de leadgen vira lead — ou vira um DESCARTE nomeado. */
function leadDoValor(
  valor: ValorDoLeadgen,
  entryTime: number | null,
  pageIdDoEntry: string | null,
): LeadDoFormulario | LeadDescartado {
  const leadgenId = texto(valor.leadgen_id);
  if (leadgenId === null) return { leadgenId: null, motivo: "sem_leadgen_id" };

  const base: LeadDoFormulario = {
    leadgenId,
    pageId: texto(valor.page_id) ?? pageIdDoEntry,
    formId: texto(valor.form_id),
    adId: texto(valor.ad_id),
    campaignId: texto(valor.campaign_id),
    criadoEm: segundos(valor.created_time),
    entradaEm: entryTime,
    nome: null,
    telefone: null,
    email: null,
    respostas: [],
    campos: {},
  };
  return leadComRespostas(base, respostasDoFieldData(valor.field_data));
}

/** O corpo CRU de uma entrega → leads + descartes nomeados. */
export function lerLeadsDoFormularioMeta(corpo: string): LeituraDoLeadAds {
  let bruto: unknown;
  try {
    bruto = JSON.parse(corpo) as unknown;
  } catch {
    return { ok: false, motivo: "json_invalido" };
  }
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) {
    return { ok: false, motivo: "json_invalido" };
  }

  const entradas = (bruto as { entry?: unknown }).entry;
  if (!Array.isArray(entradas)) return { ok: true, leads: [], descartados: [] };

  const leads: LeadDoFormulario[] = [];
  const descartados: LeadDescartado[] = [];

  for (const entrada of entradas) {
    if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) continue;
    const pagina = entrada as { id?: unknown; time?: unknown; changes?: unknown };
    const pageId = texto(pagina.id);
    const entradaEm = segundos(pagina.time);
    const mudancas = pagina.changes;
    if (!Array.isArray(mudancas)) continue;

    for (const mudanca of mudancas) {
      if (!mudanca || typeof mudanca !== "object" || Array.isArray(mudanca)) continue;
      const { field, value } = mudanca as { field?: unknown; value?: unknown };
      // Só leadgen é assunto desta porta. `messages`, `feed` e `mention` chegam
      // no MESMO endpoint assinado, e um 400 por causa deles faria a Meta …
      if (texto(field) !== "leadgen") continue;
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;

      const lido = leadDoValor(value as ValorDoLeadgen, entradaEm, pageId);
      if ("motivo" in lido) descartados.push(lido);
      else leads.push(lido);
    }
  }

  return { ok: true, leads, descartados };
}
