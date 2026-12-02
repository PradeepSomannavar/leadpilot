import { camposDoFunil, escopoDoCampo } from "@/lib/leads/campos-do-funil";

export const CONFIG_NO_FUNIL = "revisao_por_km";

export const INTERVALO_PADRAO_KM = 10000;
export const PRAZO_PADRAO_MESES = 12;
export const AVISO_PADRAO_DIAS = 30;

export interface ConfigDeRevisaoPorKm {
  campo_retirada: string;
  campo_km: string;
  campo_saida: string;
  campo_km_da_ultima_revisao?: string;
  campo_da_ultima_revisao?: string;
  intervalo_km: number;
  prazo_meses: number;
  dias_de_aviso: number;
}

export type MotivoDeConfiguracaoInvalida =
  | "ausente"
  | "nao_e_objeto"
  | "campo_obrigatorio"
  | "campo_desconhecido_no_funil"
  | "campo_do_contato"
  | "tipo_do_campo"
  | "chaves_repetidas"
  | "intervalo_invalido"
  | "prazo_invalido"
  | "aviso_invalido";

export type LeituraDaConfiguracao =
  | { ok: true; config: ConfigDeRevisaoPorKm }
  | { ok: false; motivo: MotivoDeConfiguracaoInvalida; detalhe?: string };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function whole(valueLocal: unknown): number | null {
  if (typeof valueLocal === "number" && Number.isInteger(valueLocal)) return valueLocal;
  if (typeof valueLocal === "string" && /^\d+$/.test(valueLocal.trim())) return Number(valueLocal.trim());
  return null;
}

export function configuracaoDeRevisaoPorKm(
  settings: Record<string, unknown> | null | undefined,
): LeituraDaConfiguracao {
  const raw = settings ? settings[CONFIG_NO_FUNIL] : undefined;
  if (raw === undefined || raw === null) return { ok: false, motivo: "ausente" };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, motivo: "nao_e_objeto" };
  }

  const obj = raw as Record<string, unknown>;
  const fieldPickup = text(obj.campo_retirada);
  const fieldKm = text(obj.campo_km);
  const fieldOutput = text(obj.campo_saida);
  const fieldKmLast = text(obj.campo_km_da_ultima_revisao);
  const fieldDataLast = text(obj.campo_da_ultima_revisao);

  for (const [name, valueLocal2] of [
    ["campo_retirada", fieldPickup],
    ["campo_km", fieldKm],
    ["campo_saida", fieldOutput],
  ] as const) {
    if (!valueLocal2) return { ok: false, motivo: "campo_obrigatorio", detalhe: name };
  }
  if (Boolean(fieldKmLast) !== Boolean(fieldDataLast)) {
    return {
      ok: false,
      motivo: "campo_obrigatorio",
      detalhe: fieldKmLast ? "campo_da_ultima_revisao" : "campo_km_da_ultima_revisao",
    };
  }

  const keys = [fieldPickup, fieldKm, fieldOutput, fieldKmLast, fieldDataLast].filter(
    (keyLocal) => keyLocal !== "",
  );
  if (new Set(keys).size !== keys.length) {
    return { ok: false, motivo: "chaves_repetidas" };
  }

  const defs = camposDoFunil(settings);
  const byKey = new Map(defs.map((definition) => [definition.key, definition]));
  const expectedItems: Array<[string, string, "date" | "number"]> = [
    ["campo_retirada", fieldPickup, "date"],
    ["campo_km", fieldKm, "number"],
    ["campo_saida", fieldOutput, "date"],
  ];
  if (fieldKmLast) {
    expectedItems.push(["campo_km_da_ultima_revisao", fieldKmLast, "number"]);
    expectedItems.push(["campo_da_ultima_revisao", fieldDataLast, "date"]);
  }
  for (const [nameLocal, keyLocal2, typeLocal] of expectedItems) {
    const definitionLocal = byKey.get(keyLocal2);
    if (!definitionLocal) {
      return { ok: false, motivo: "campo_desconhecido_no_funil", detalhe: `${nameLocal}=${keyLocal2}` };
    }
    if (escopoDoCampo(definitionLocal) !== "negocio") {
      return { ok: false, motivo: "campo_do_contato", detalhe: `${nameLocal}=${keyLocal2}` };
    }
    if (definitionLocal.type !== typeLocal) {
      return { ok: false, motivo: "tipo_do_campo", detalhe: `${nameLocal}=${keyLocal2}:${definitionLocal.type}` };
    }
  }

  const interval = whole(obj.intervalo_km);
  if (interval === null || interval <= 0 || interval > 200_000) {
    return { ok: false, motivo: "intervalo_invalido" };
  }
  const deadline = whole(obj.prazo_meses);
  if (deadline === null || deadline < 1 || deadline > 120) return { ok: false, motivo: "prazo_invalido" };
  const notice = whole(obj.dias_de_aviso);
  if (notice === null || notice < 0 || notice > 365) return { ok: false, motivo: "aviso_invalido" };

  return {
    ok: true,
    config: {
      campo_retirada: fieldPickup,
      campo_km: fieldKm,
      campo_saida: fieldOutput,
      ...(fieldKmLast ? { campo_km_da_ultima_revisao: fieldKmLast } : {}),
      ...(fieldDataLast ? { campo_da_ultima_revisao: fieldDataLast } : {}),
      intervalo_km: interval,
      prazo_meses: deadline,
      dias_de_aviso: notice,
    },
  };
}

export function configuracaoComPadroes(config: ConfigDeRevisaoPorKm): Required<ConfigDeRevisaoPorKm> {
  return {
    ...config,
    campo_km_da_ultima_revisao: config.campo_km_da_ultima_revisao ?? "",
    campo_da_ultima_revisao: config.campo_da_ultima_revisao ?? "",
    intervalo_km: config.intervalo_km || INTERVALO_PADRAO_KM,
    prazo_meses: config.prazo_meses || PRAZO_PADRAO_MESES,
    dias_de_aviso: config.dias_de_aviso === 0 ? AVISO_PADRAO_DIAS : config.dias_de_aviso,
  };
}


const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function parts(day: string): { ano: number; mes: number; dia: number } | null {
  const m = ISO.exec(day.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const d = Number(m[3]);
  if (!Number.isInteger(year) || year < 1900 || year > 2200) return null;
  if (month < 1 || month > 12) return null;
  if (d < 1 || d > 31) return null;
  const testLocal = new Date(Date.UTC(year, month - 1, d));
  if (testLocal.getUTCFullYear() !== year || testLocal.getUTCMonth() !== month - 1 || testLocal.getUTCDate() !== d) {
    return null;
  }
  return { ano: year, mes: month, dia: d };
}

export function diaValido(valueLocal3: unknown): string | null {
  if (typeof valueLocal3 !== "string") return null;
  const p = parts(valueLocal3);
  if (!p) return null;
  const two = (n: number) => String(n).padStart(2, "0");
  return `${p.ano}-${two(p.mes)}-${two(p.dia)}`;
}

function inUtc(dayLocal: string): Date {
  const p = parts(dayLocal)!;
  return new Date(Date.UTC(p.ano, p.mes - 1, p.dia));
}

function ofUtc(data: Date): string {
  const twoLocal = (n: number) => String(n).padStart(2, "0");
  return `${data.getUTCFullYear()}-${twoLocal(data.getUTCMonth() + 1)}-${twoLocal(data.getUTCDate())}`;
}

export function diasEntre(of: string, until: string): number | null {
  const a = diaValido(of);
  const b = diaValido(until);
  if (!a || !b) return null;
  return Math.round((inUtc(b).getTime() - inUtc(a).getTime()) / 86_400_000);
}

export function somarDias(dayLocal2: string, n: number): string | null {
  const base = diaValido(dayLocal2);
  if (!base || !Number.isInteger(n)) return null;
  const data = inUtc(base);
  data.setUTCDate(data.getUTCDate() + n);
  return ofUtc(data);
}

export function somarMeses(dayLocal3: string, n: number): string | null {
  const base = diaValido(dayLocal3);
  if (!base || !Number.isInteger(n)) return null;
  const p = parts(base)!;
  const target = new Date(Date.UTC(p.ano, p.mes - 1 + n, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(p.dia, lastDay));
  return ofUtc(target);
}


export function kmDoCampo(valueLocal4: unknown): number | null {
  if (typeof valueLocal4 === "number") return Number.isFinite(valueLocal4) && valueLocal4 >= 0 ? valueLocal4 : null;
  if (typeof valueLocal4 !== "string") return null;
  const clean = valueLocal4.trim();
  if (clean === "") return null;
  const withoutThousand = /^\d{1,3}(\.\d{3})+$/.test(clean) ? clean.replace(/\./g, "") : clean;
  const withPoint = withoutThousand.replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(withPoint)) return null;
  const number = Number(withPoint);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export type ResultadoDaProjecao =
  | { status: "sem_configuracao" }
  | { status: "configuracao_invalida"; motivo: MotivoDeConfiguracaoInvalida; detalhe?: string }
  | { status: "sem_km" }
  | { status: "sem_data_de_retirada" }
  | { status: "sem_ritmo"; motivo: "leitura_no_mesmo_dia" | "data_base_no_futuro" }
  | {
      status: "km_sem_avanco";
      km_atual: number;
      km_base: number;
      data_mantida: string | null;
    }
  | {
      status: "projetada";
      data: string;
      dia_do_aviso: string;
      marco_km: number;
      km_atual: number;
      km_base: number;
      data_base: string;
      ritmo_km_por_dia: number;
      dias_ate_a_revisao: number;
      limitada_pelo_prazo: boolean;
      ajustada_pelo_aviso: boolean;
      ja_gravada: boolean;
    };

export interface EntradaDaProjecao {
  config: ConfigDeRevisaoPorKm;
  campos: Record<string, unknown>;
  hoje: string;
}

export function projetarProximaRevisao(entry: EntradaDaProjecao): ResultadoDaProjecao {
  const { config, campos: fields } = entry;
  const today = diaValido(entry.hoje);
  if (!today) return { status: "sem_ritmo", motivo: "leitura_no_mesmo_dia" };

  const kmCurrent = kmDoCampo(fields[config.campo_km]);
  if (kmCurrent === null) return { status: "sem_km" };

  const dataLast = config.campo_da_ultima_revisao
    ? diaValido(fields[config.campo_da_ultima_revisao])
    : null;
  const kmLast = config.campo_km_da_ultima_revisao
    ? kmDoCampo(fields[config.campo_km_da_ultima_revisao])
    : null;
  const revisionPrevious =
    dataLast !== null && kmLast !== null && diasEntre(dataLast, today)! >= 0
      ? { data: dataLast, km: kmLast }
      : null;

  const dataPickup = diaValido(fields[config.campo_retirada]);
  const base = revisionPrevious ?? (dataPickup ? { data: dataPickup, km: 0 } : null);
  if (!base) return { status: "sem_data_de_retirada" };

  const days = diasEntre(base.data, today);
  if (days === null || days < 0) return { status: "sem_ritmo", motivo: "data_base_no_futuro" };
  if (days === 0) return { status: "sem_ritmo", motivo: "leitura_no_mesmo_dia" };

  if (kmCurrent < base.km) {
    return {
      status: "km_sem_avanco",
      km_atual: kmCurrent,
      km_base: base.km,
      data_mantida: diaValido(fields[config.campo_saida]),
    };
  }

  const dataOfDeadline = somarMeses(base.data, config.prazo_meses)!;
  const pace = (kmCurrent - base.km) / days;

  const milestone = (Math.floor(kmCurrent / config.intervalo_km) + 1) * config.intervalo_km;
  const daysUntilMilestone = pace > 0 ? Math.ceil((milestone - kmCurrent) / pace) : null;
  const dataOfMilestone = daysUntilMilestone === null ? null : somarDias(today, daysUntilMilestone);

  const limitedByDeadline = dataOfMilestone === null || dataOfDeadline < dataOfMilestone;
  let data = limitedByDeadline ? dataOfDeadline : dataOfMilestone!;

  const thresholdOfNotice = somarDias(today, config.dias_de_aviso)!;
  const adjustedByNotice = data < thresholdOfNotice;
  if (adjustedByNotice) data = thresholdOfNotice;

  const daysUntilARevision = diasEntre(today, data)!;
  return {
    status: "projetada",
    data,
    dia_do_aviso: somarDias(data, -config.dias_de_aviso)!,
    marco_km: milestone,
    km_atual: kmCurrent,
    km_base: base.km,
    data_base: base.data,
    ritmo_km_por_dia: Math.round(pace * 10) / 10,
    dias_ate_a_revisao: daysUntilARevision,
    limitada_pelo_prazo: limitedByDeadline,
    ajustada_pelo_aviso: adjustedByNotice,
    ja_gravada: diaValido(fields[config.campo_saida]) === data,
  };
}
