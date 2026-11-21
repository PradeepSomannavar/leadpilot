/**
 * O gatilho "N dias até uma data do funil" (issue #989) — a parte que NÃO fala
 * com o banco.
 */
/** O nome do gatilho no `event_log`, na regra e no rótulo da tela. */
export const GATILHO_DE_DATA_DO_FUNIL = "lead.date_field_due";

/** Dez anos para cada lado da data. Fora disso é dedo no teclado, não regra. */
export const DIAS_MIN = -3650;
export const DIAS_MAX = 3650;

/** O que a regra guarda em `automation_rules.trigger_config`. */
export interface ConfigDoGatilhoDeData {
  /** O funil dono do campo — `pipelines.id`. */
  pipeline_id: string;
  /** A CHAVE do campo de data em `pipelines.settings.fields`, não o rótulo. */
  campo: string;
  /** Dias ATÉ a data. Negativo = depois dela. */
  dias: number;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})/;
const BRASILEIRA = /^(\d{2})\/(\d{2})\/(\d{4})$/;

/** A data do lead em `YYYY-MM-DD`, ou `null` se ali não há data. */
function dataDoValor(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const texto = valor.trim();

  const iso = ISO.exec(texto);
  if (iso) {
    const [, ano, mes, dia] = iso;
    if (ano && mes && dia) return dataValida(ano, mes, dia);
  }

  const brasileira = BRASILEIRA.exec(texto);
  if (brasileira) {
    const [, dia, mes, ano] = brasileira;
    if (ano && mes && dia) return dataValida(ano, mes, dia);
  }

  return null;
}

function dataValida(ano: string, mes: string, dia: string): string | null {
  const a = Number(ano);
  const m = Number(mes);
  const d = Number(dia);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;

  const data = new Date(Date.UTC(a, m - 1, d));
  const coerente =
    data.getUTCFullYear() === a && data.getUTCMonth() === m - 1 && data.getUTCDate() === d;
  return coerente ? `${ano}-${mes}-${dia}` : null;
}

/** Soma (ou subtrai) dias a uma data, no calendário. */
export function somarDias(dia: string, dias: number): string {
  const alvo = dataDoValor(dia);
  if (!alvo || !Number.isInteger(dias)) return "";

  const [ano, mes, d] = alvo.split("-").map(Number);
  if (ano === undefined || mes === undefined || d === undefined) return "";
  const base = Date.UTC(ano, mes - 1, d) + dias * 86_400_000;
  return new Date(base).toISOString().slice(0, 10);
}

/** O dia que a varredura de hoje persegue: o hoje local mais (ou menos) N dias. */
export function diaAlvo(hojeLocal: string, dias: number): string {
  return somarDias(hojeLocal, dias);
}

/** A mesma data escrita à brasileira (`dd/mm/aaaa`) — a forma da importação/CSV. */
export function diaBrasileiro(dia: string): string {
  const alvo = dataDoValor(dia);
  if (!alvo) return "";
  const [ano, mes, d] = alvo.split("-");
  return `${d}/${mes}/${ano}`;
}

/** A data do lead cai hoje, para este N? */
export function casaNaData(valor: unknown, hojeLocal: string, dias: number): boolean {
  const hoje = dataDoValor(hojeLocal);
  const data = dataDoValor(valor);
  if (!hoje || !data || !Number.isInteger(dias)) return false;

  return diaAlvo(hoje, dias) === data;
}

/**
 * O `rule_id` que a varredura carimba no payload — o evento é DIRIGIDO a UMA
 * regra, e não a toda regra do gatilho.
 */
export function regraDoEvento(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const id = (payload as Record<string, unknown>).rule_id;
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

/** A chave do "já disparei": um par regra+lead, sem janela de tempo. */
export function chaveDeDisparo(regraId: string, leadId: string): string {
  return `${regraId}:${leadId}`;
}

/** A MESMA chave com o VALOR da data no meio (#1540) — o rearme. */
export function chaveDeDisparoComValor(regraId: string, leadId: string, valor: unknown): string {
  return `${regraId}:${leadId}:${valorNormalizado(valor)}`;
}

/** A data em `YYYY-MM-DD`, ou `""` para o que não é data (nunca casa). */
export function valorNormalizado(valor: unknown): string {
  return typeof valor === "string" ? somarDias(valor, 0) : "";
}

/** Tira do lote quem já disparou ESTA regra. */
export function naoDisparados(
  leads: readonly string[],
  jaEmitidos: ReadonlySet<string>,
  regraId: string,
): string[] {
  return leads.filter((lead) => !jaEmitidos.has(chaveDeDisparo(regraId, lead)));
}

/** Lê a configuração do gatilho como ela veio do banco (jsonb) ou da tela. */
export function configDoGatilhoDeData(bruto: unknown): ConfigDoGatilhoDeData | null {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return null;

  const { pipeline_id: pipelineId, campo, dias } = bruto as Record<string, unknown>;
  if (typeof pipelineId !== "string" || !pipelineId.trim()) return null;
  if (typeof campo !== "string" || !campo.trim()) return null;
  if (!Number.isInteger(dias)) return null;

  const n = dias as number;
  if (n < DIAS_MIN || n > DIAS_MAX) return null;

  return { pipeline_id: pipelineId.trim(), campo: campo.trim(), dias: n };
}
