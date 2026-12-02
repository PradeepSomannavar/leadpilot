
import { isHolidayBR } from "@/lib/lgpd/holidays-br";
import { perfilDoPais } from "@/lib/legal/perfil-do-pais";
import { dataIsoNoFuso, somarDiasNoFuso } from "@/lib/propostas/data-no-fuso";
import { FUSO_PADRAO, fusoValido } from "@/lib/tempo/fusos";

import type { Logger } from "../obs/logger";
import type { Queryable } from "../queue/queue";


export interface FeriadoNoTurno {

  hojeEm: string;

  amanhaEm: string;
  hoje: boolean;
  amanha: boolean;
}


function dayMonthYear(dataIso: string): string {
  const [year, month, day] = dataIso.split("-");
  return `${day}/${month}/${year}`;
}


function isHolidayNationalBrazilian(dataIso: string): boolean {
  return isHolidayBR(new Date(`${dataIso}T12:00:00.000Z`));
}


export function ehFeriadoNacionalNoFuso(instant: Date, timeZone: string): boolean {
  return isHolidayNationalBrazilian(dataIsoNoFuso(instant, fusoValido(timeZone) ? timeZone : FUSO_PADRAO));
}


export function feriadoNacionalNoTurno(
  now: Date,
  timeZoneLocal: string,
  countryLocal: string | null | undefined,
): FeriadoNoTurno | null {


  if (perfilDoPais(countryLocal).codigo !== "BR") return null;

  const timeZoneInEffect = fusoValido(timeZoneLocal) ? timeZoneLocal : FUSO_PADRAO;
  const todayIn = dataIsoNoFuso(now, timeZoneInEffect);
  const tomorrowIn = somarDiasNoFuso(now, 1, timeZoneInEffect);

  return {
    hojeEm: todayIn,
    amanhaEm: tomorrowIn,
    hoje: isHolidayNationalBrazilian(todayIn),
    amanha: isHolidayNationalBrazilian(tomorrowIn),
  };
}


export async function lerFeriadoDoTurno(
  db: Queryable,
  organizationId: string,
  nowLocal: Date,
  timeZoneLocal2: string,
  log?: Logger,
): Promise<FeriadoNoTurno | null> {
  let countryLocal2: string | null = null;
  try {
    const { rows } = await db.query<{ country: string | null }>(
      "select country from organizations where id = $1",
      [organizationId],
    );
    countryLocal2 = rows[0]?.country ?? null;
  } catch (err) {
    log?.warn("não consegui ler o país da organização — o turno segue sem feriado nacional", {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
    return null;
  }
  return feriadoNacionalNoTurno(nowLocal, timeZoneLocal2, countryLocal2);
}


export function blocoDoFeriado(f: FeriadoNoTurno | null): string {
  if (f === null) return "";

  const today = `Today (${dayMonthYear(f.hojeEm)})`;
  const tomorrow = `Tomorrow (${dayMonthYear(f.amanhaEm)})`;

  if (f.hoje && f.amanha) {
    return [
      "## National holiday",
      `${today} and ${tomorrow.charAt(0).toLowerCase()}${tomorrow.slice(1)} are national holidays in Brazil. A national holiday isn't a business day: the normal business hours DON'T apply to either day. Don't promise service on those days and don't invite the person to come to the store without first confirming with the team.`,
    ].join("\n");
  }

  if (f.hoje) {
    return [
      "## National holiday",
      `${today} is a national holiday in Brazil. A national holiday isn't a business day: the normal business hours DON'T apply today. Don't say the company is open today or invite the person to come to the store without first confirming with the team.`,
    ].join("\n");
  }

  if (f.amanha) {
    return [
      "## National holiday",
      `${tomorrow} is a national holiday in Brazil. A national holiday isn't a business day: the normal business hours DON'T apply tomorrow. Don't promise service for tomorrow assuming a business day or book an appointment then; if the person asks, confirm with the team.`,
    ].join("\n");
  }

  return [
    "## National holiday",
    `${today} and ${tomorrow.charAt(0).toLowerCase()}${tomorrow.slice(1)} are NOT national holidays in Brazil.`,
  ].join("\n");
}
