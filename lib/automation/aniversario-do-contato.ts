/** O ANIVERSÁRIO COM ANTECEDÊNCIA (issue #3726) — a parte que NÃO fala com o banco. */
import { somarDias } from "@/lib/automation/gatilho-de-data-do-funil";

/** Quantos dias ANTES do aniversário o aviso pode sair. */
export const DIAS_DE_ANTECEDENCIA_MIN = 0;
export const DIAS_DE_ANTECEDENCIA_MAX = 365;

/** O que a regra guarda em `automation_rules.trigger_config`. */
export interface ConfigDoAniversario {
  /** Dias de antecedência. `0` = no dia do aniversário, como sempre foi. */
  dias_antecedencia: number;
}

/** Lê a configuração do gatilho como ela veio do banco (jsonb) ou da tela. */
export function configDoAniversario(bruto: unknown): ConfigDoAniversario | null {
  if (bruto === undefined || bruto === null) return { dias_antecedencia: 0 };
  if (typeof bruto !== "object" || Array.isArray(bruto)) return null;

  const valor = (bruto as Record<string, unknown>).dias_antecedencia;
  if (valor === undefined || valor === null) return { dias_antecedencia: 0 };
  if (typeof valor !== "number" || !Number.isInteger(valor)) return null;
  if (valor < DIAS_DE_ANTECEDENCIA_MIN || valor > DIAS_DE_ANTECEDENCIA_MAX) return null;

  return { dias_antecedencia: valor };
}

/** O dia do ANIVERSÁRIO que a varredura de hoje persegue: hoje local + N dias. */
export function aniversarioDoAviso(hojeLocal: string, diasDeAntecedencia: number): string {
  if (!Number.isInteger(diasDeAntecedencia)) return "";
  return somarDias(hojeLocal, diasDeAntecedencia);
}

/** O ano do aniversário — a chave da trava anual. */
export function anoDoAniversario(dataDoAniversario: string): number | null {
  const m = /^(\d{4})-\d{2}-\d{2}$/.exec(dataDoAniversario);
  if (m === null) return null;
  return Number(m[1]);
}

/** Ano bissexto pela regra do calendário (2100 não é, 2000 é). */
function ehBissexto(ano: number): boolean {
  return (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;
}

/** Quais `birthday_md` esta varredura procura hoje (mês*100 + dia). */
export function aniversariosAlvo(hojeLocal: string, diasDeAntecedencia: number): number[] {
  const alvo = aniversarioDoAviso(hojeLocal, diasDeAntecedencia);
  if (!alvo) return [];

  const [ano, mes, dia] = alvo.split("-").map(Number);
  if (ano === undefined || mes === undefined || dia === undefined) return [];
  if (!ano || !mes || !dia) return [];

  const md = mes * 100 + dia;
  return md === 228 && !ehBissexto(ano) ? [228, 229] : [md];
}
