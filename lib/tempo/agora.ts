/** O BLOCO QUE DIZ AO MODELO QUE HORAS SÃO. */

import { partesNoFuso, diaDaSemanaLocal, offsetEmMinutos } from "@/lib/agenda/fuso";
import { FUSO_PADRAO, fusoValido } from "@/lib/tempo/fusos";

/** Domingo = 0, a mesma régua de `diaDaSemanaLocal` e do `dow` da jornada. */
const DIAS_DA_SEMANA = [
  "domingo",
  "segunda-feira",
  "Tuesday",
  "quarta-feira",
  "quinta-feira",
  "sexta-feira",
  "sábado",
] as const;

const doisDigitos = (n: number): string => String(n).padStart(2, "0");

/** O bloco `## Agora`, pronto para entrar no sufixo por-lead da abertura. */
export function renderAgora(agora: Date, fuso: string): string {
  const fusoEmVigor = fusoValido(fuso) ? fuso : FUSO_PADRAO;
  const p = partesNoFuso(agora, fusoEmVigor);
  const diaDaSemana = DIAS_DA_SEMANA[diaDaSemanaLocal(agora, fusoEmVigor)] ?? "";

  return [
    "## Agora",
    `${diaDaSemana}, ${doisDigitos(p.dia)}/${doisDigitos(p.mes)}/${p.ano}, ` +
      `${doisDigitos(p.hora)}:${doisDigitos(p.minuto)} (${fusoEmVigor})`,
    `instante_absoluto: ${agora.toISOString()}`,
    "This is where every date comes from: whatever the person says in words (\"tomorrow\", \"Thursday\", \"next week\") you work out from this date, never from memory. A tool that asks for an instant receives the `instante_absoluto` format; with the person you speak naturally (\"Thursday at 2pm\").",
  ].join("\n");
}

/** "quinta-feira 04/09 às 14:00" — um instante na parede daquele fuso. */
/**
 * O instante, escrito na hora de parede do fuso da organização — ISO 8601 com o
 * OFFSET REAL daquele fuso naquele instante (`2026-09-02T15:45:38-03:00`), nunca …
 */
export function isoLocalComOffset(instante: Date, fuso: string): string {
  const fusoEmVigor = fusoValido(fuso) ? fuso : FUSO_PADRAO;
  const p = partesNoFuso(instante, fusoEmVigor);
  const offsetMin = Math.round(offsetEmMinutos(instante, fusoEmVigor));
  const sinal = offsetMin < 0 ? "-" : "+";
  const abs = Math.abs(offsetMin);
  const offsetHoras = doisDigitos(Math.floor(abs / 60));
  const offsetMinutos = doisDigitos(abs % 60);
  return (
    `${p.ano}-${doisDigitos(p.mes)}-${doisDigitos(p.dia)}T` +
    `${doisDigitos(p.hora)}:${doisDigitos(p.minuto)}:${doisDigitos(p.segundo)}` +
    `${sinal}${offsetHoras}:${offsetMinutos}`
  );
}

/** O INSTANTE QUE VEIO DO BANCO — duas formas na entrada, uma na saída. */
export function instanteDoBanco(valor: unknown): string | null {
  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : valor.toISOString();
  }
  if (typeof valor === "string" && valor.trim() !== "") {
    const ms = Date.parse(valor);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  return null;
}

export function rotuloLocal(instante: Date, fuso: string): string {
  const fusoEmVigor = fusoValido(fuso) ? fuso : FUSO_PADRAO;
  const p = partesNoFuso(instante, fusoEmVigor);
  const diaDaSemana = DIAS_DA_SEMANA[new Date(Date.UTC(p.ano, p.mes - 1, p.dia)).getUTCDay()] ?? "";
  return `${diaDaSemana} ${doisDigitos(p.dia)}/${doisDigitos(p.mes)} às ${doisDigitos(p.hora)}:${doisDigitos(p.minuto)}`;
}
