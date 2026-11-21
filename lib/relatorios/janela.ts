/** A JANELA DO RELATÓRIO COMERCIAL — dia civil no fuso da ORGANIZAÇÃO. */
import { fusoValido } from "@/lib/reports/atividades";

/** Fuso de reserva: organização sem `timezone` configurado. */
export const TZ_PADRAO = "UTC";

/**
 * O TETO DE PERÍODO DA TELA DE FATURAMENTO — um valor e uma conta, para as duas
 * rotas que a tela chama com o mesmo `de`/`ate`:
 */
export const JANELA_MAXIMA_DIAS = 400;

/**
 * O período passa do teto? A régua é a DISTÂNCIA entre os dois dias (`ate - de`),
 * a mesma que `/reports/financeiro` sempre usou:
 */
export function periodoPassaDoTeto(de: string, ate: string): boolean {
  const dias = (Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000;
  return dias > JANELA_MAXIMA_DIAS;
}

/**
 * O fuso pedido serve? Nome torto vai para `Intl` e levanta exceção — a entrada
 * é do banco (ou de uma query string), então a validação é antes do uso.
 */
export function fusoDoRelatorio(tz: string | null | undefined): string {
  const limpo = (tz ?? "").trim();
  return limpo !== "" && fusoValido(limpo) ? limpo : TZ_PADRAO;
}

/** O dia civil seguinte a `YYYY-MM-DD` (aritmética em UTC, sem fuso). */
export function proximoDia(data: string): string {
  const [ano, mes, dia] = data.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(ano, mes - 1, dia + 1)).toISOString().slice(0, 10);
}

/** As partes de parede de um instante no fuso pedido. */
export function partesLocais(
  instante: Date,
  tz: string,
): { ano: number; mes: number; dia: number; hora: number; minuto: number; segundo: number } {
  const formato = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const partes: Record<string, string> = {};
  for (const parte of formato.formatToParts(instante)) partes[parte.type] = parte.value;
  return {
    ano: Number(partes.year),
    mes: Number(partes.month),
    dia: Number(partes.day),
    hora: Number(partes.hour),
    minuto: Number(partes.minute),
    segundo: Number(partes.second),
  };
}

/** O dia civil de um instante, no fuso pedido. */
export function dataNoFuso(instante: Date, tz: string): string {
  const p = partesLocais(instante, tz);
  const dois = (n: number) => String(n).padStart(2, "0");
  return `${p.ano}-${dois(p.mes)}-${dois(p.dia)}`;
}

/** `2026-09-01` em `tz` → instante UTC do começo daquele dia LOCAL. */
export function inicioDoDia(data: string, tz: string): Date {
  const pretendido = Date.parse(`${data}T00:00:00Z`);
  const primeira = deslocamentoDe(pretendido, tz);
  const tentativa = pretendido - primeira;
  const segunda = deslocamentoDe(tentativa, tz);
  return new Date(segunda === primeira ? tentativa : pretendido - segunda);
}

/** Quanto o relógio local está à frente do UTC naquele instante, em ms. */
function deslocamentoDe(instanteUtcMs: number, tz: string): number {
  const p = partesLocais(new Date(instanteUtcMs), tz);
  const localComoUtc = Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo);
  return localComoUtc - instanteUtcMs;
}

/**
 * O período pedido, já resolvido em instantes: civil (para a resposta e para a
 * tela) e ISO (para o filtro no banco).
 */
export interface JanelaDoRelatorio {
  /** Primeiro dia civil, inclusivo. */
  de: string;
  /** Último dia civil, INCLUSIVO — o `to` é o começo do dia seguinte. */
  ate: string;
  tz: string;
  /** `[from, to)`: o que vai para `closed_at >= from` e `closed_at < to`. */
  from: string;
  to: string;
}

/** Monta a janela a partir dos dois dias civis e do fuso da organização. */
export function janelaDoRelatorio(de: string, ate: string, tz: string): JanelaDoRelatorio {
  const fuso = fusoDoRelatorio(tz);
  return {
    de,
    ate,
    tz: fuso,
    from: inicioDoDia(de, fuso).toISOString(),
    to: inicioDoDia(proximoDia(ate), fuso).toISOString(),
  };
}

/**
 * O período PADRÃO do painel: do primeiro dia do mês corrente até hoje, no fuso
 * da organização.
 */
export function periodoPadrao(agora: Date, tz: string): { de: string; ate: string } {
  const fuso = fusoDoRelatorio(tz);
  const hoje = dataNoFuso(agora, fuso);
  return { de: `${hoje.slice(0, 7)}-01`, ate: hoje };
}
