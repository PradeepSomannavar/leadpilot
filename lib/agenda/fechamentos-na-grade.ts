/** O FECHAMENTO NA GRADE — a faixa fechada de "Dias fora da rotina" em INSTANTES. */
import { instanteDe } from "./fuso";
import { paredeDeMinutos } from "./horarios-livres";
import { lerJornadaDoBanco } from "./jornada";

/** O que a grade recebe: um fechamento já em instantes, de uma pessoa. */
export type FechamentoDaGrade = {
  id: string;
  /** Quem está fechado — a grade filtra pela mesma pessoa que os agendamentos. */
  responsavelId: string;
  /** ISO-8601 (UTC). */
  comeca: string;
  termina: string;
  /** O "Motivo (opcional)" de quem fechou — DADO DO OPERADOR, nunca traduzido. */
  motivo: string | null;
};

/** O fuso em que o MOTOR lê as exceções desta pessoa (o mesmo de `consulta.ts`). */
export function fusoDasExcecoes(scheduleDoBanco: unknown, fusoDaOrganizacao: string): string {
  const leitura = lerJornadaDoBanco(scheduleDoBanco);
  return leitura.ok ? leitura.jornada.timezone : fusoDaOrganizacao;
}

/** Uma linha de exceção em instantes, no fuso da regra. `24:00` vira a meia-noite seguinte. */
export function instantesDaExcecao(
  linha: { exception_date: string; start_minute: number; end_minute: number },
  fuso: string,
): { comeca: string; termina: string } {
  const [ano = 1970, mes = 1, dia = 1] = linha.exception_date.split("-").map(Number);
  return {
    comeca: instanteDe(paredeDeMinutos(ano, mes, dia, linha.start_minute), fuso).toISOString(),
    termina: instanteDe(paredeDeMinutos(ano, mes, dia, linha.end_minute), fuso).toISOString(),
  };
}
