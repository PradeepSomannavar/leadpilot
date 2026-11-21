/** O FERIADO NACIONAL NO TURNO — o fato que faltava no contexto do agente. */
import { isHolidayBR } from "@/lib/lgpd/holidays-br";
import { perfilDoPais } from "@/lib/legal/perfil-do-pais";
import { dataIsoNoFuso, somarDiasNoFuso } from "@/lib/propostas/data-no-fuso";
import { FUSO_PADRAO, fusoValido } from "@/lib/tempo/fusos";

import type { Logger } from "../obs/logger";
import type { Queryable } from "../queue/queue";

/** O que o turno precisa saber: as duas datas locais e se cada uma é feriado. */
export interface FeriadoNoTurno {
  /** Data civil de HOJE na organização, `YYYY-MM-DD`. */
  hojeEm: string;
  /** Data civil de AMANHÃ na organização, `YYYY-MM-DD`. */
  amanhaEm: string;
  hoje: boolean;
  amanha: boolean;
}

/** `2026-11-02` → `02/11/2026`, o formato que o agente lê e repete. */
function diaMesAno(dataIso: string): string {
  const [ano, mes, dia] = dataIso.split("-");
  return `${dia}/${mes}/${ano}`;
}

/** A data CIVIL recebe a régua brasileira de feriado, sem segunda lista. */
function ehFeriadoNacionalBrasileiro(dataIso: string): boolean {
  return isHolidayBR(new Date(`${dataIso}T12:00:00.000Z`));
}

/**
 * O dia civil de `instante`, no `fuso`, é feriado nacional brasileiro? É a
 * régua de `feriadoNacionalNoTurno` para um instante qualquer — a opção "não …
 */
export function ehFeriadoNacionalNoFuso(instante: Date, fuso: string): boolean {
  return ehFeriadoNacionalBrasileiro(dataIsoNoFuso(instante, fusoValido(fuso) ? fuso : FUSO_PADRAO));
}

/**
 * Hoje e amanhã são feriado nacional? `null` = o país não é o Brasil, e a
 * pergunta não se aplica a esta organização.
 */
export function feriadoNacionalNoTurno(
  agora: Date,
  fuso: string,
  pais: string | null | undefined,
): FeriadoNoTurno | null {
  // `perfilDoPais` é a régua de país do repo: nulo/vazio = Brasil, e país
  // desconhecido degrada para o mesmo padrão (com rastro no log, lá).
  if (perfilDoPais(pais).codigo !== "BR") return null;

  const fusoEmVigor = fusoValido(fuso) ? fuso : FUSO_PADRAO;
  const hojeEm = dataIsoNoFuso(agora, fusoEmVigor);
  const amanhaEm = somarDiasNoFuso(agora, 1, fusoEmVigor);

  return {
    hojeEm,
    amanhaEm,
    hoje: ehFeriadoNacionalBrasileiro(hojeEm),
    amanha: ehFeriadoNacionalBrasileiro(amanhaEm),
  };
}

/**
 * O fato do turno, lido do banco: o país vem de `organizations.country` (nulo =
 * Brasil, a régua de `perfil-do-pais.ts`) e o resto é `feriadoNacionalNoTurno`.
 */
export async function lerFeriadoDoTurno(
  db: Queryable,
  organizationId: string,
  agora: Date,
  fuso: string,
  log?: Logger,
): Promise<FeriadoNoTurno | null> {
  let pais: string | null = null;
  try {
    const { rows } = await db.query<{ country: string | null }>(
      "select country from organizations where id = $1",
      [organizationId],
    );
    pais = rows[0]?.country ?? null;
  } catch (err) {
    log?.warn("não consegui ler o país da organização — o turno segue sem feriado nacional", {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
    return null;
  }
  return feriadoNacionalNoTurno(agora, fuso, pais);
}

/**
 * O bloco `## Feriado nacional` que entra no sufixo por-lead do turno, ao lado
 * do `## Agora`. Vazio (`''`) quando o país não é o Brasil.
 */
export function blocoDoFeriado(f: FeriadoNoTurno | null): string {
  if (f === null) return "";

  const hoje = `Today (${diaMesAno(f.hojeEm)})`;
  const amanha = `Tomorrow (${diaMesAno(f.amanhaEm)})`;

  if (f.hoje && f.amanha) {
    return [
      "## National holiday",
      `${hoje} and ${amanha.charAt(0).toLowerCase()}${amanha.slice(1)} are national holidays in Brazil. A national holiday isn't a business day: the normal business hours DON'T apply to either day. Don't promise service on those days and don't invite the person to come to the store without first confirming with the team.`,
    ].join("\n");
  }

  if (f.hoje) {
    return [
      "## National holiday",
      `${hoje} is a national holiday in Brazil. A national holiday isn't a business day: the normal business hours DON'T apply today. Don't say the company is open today or invite the person to come to the store without first confirming with the team.`,
    ].join("\n");
  }

  if (f.amanha) {
    return [
      "## National holiday",
      `${amanha} is a national holiday in Brazil. A national holiday isn't a business day: the normal business hours DON'T apply tomorrow. Don't promise service for tomorrow assuming a business day or book an appointment then; if the person asks, confirm with the team.`,
    ].join("\n");
  }

  return [
    "## National holiday",
    `${hoje} and ${amanha.charAt(0).toLowerCase()}${amanha.slice(1)} are NOT national holidays in Brazil.`,
  ].join("\n");
}
