
export interface CasoDaConversa {
  status: string;
  encerradoEm: string | null;
  atualizadoEm?: string | null;
}

export type MotivoDoCaso = "caso_aguardando_cliente" | "caso_encerrado";

const REQUESTS_PERSON = new Set(["awaiting_human", "escalated"]);
const WAITING_CUSTOMER = new Set(["awaiting_lead"]);
const CLOSED_ITEMS = new Set(["resolved", "cancelled"]);

function instant(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

export function motivoParaNaoRotear(
  caseLocal: CasoDaConversa | null | undefined,
  lastEntryOfCustomer: string | null | undefined,
): MotivoDoCaso | null {
  if (!caseLocal) return null;
  if (REQUESTS_PERSON.has(caseLocal.status)) return null;
  const spokeIn = instant(lastEntryOfCustomer);
  const spokeAfter = (milestone: string | null | undefined): boolean => {
    const since = instant(milestone);
    return since !== null && spokeIn !== null && spokeIn > since;
  };
  if (WAITING_CUSTOMER.has(caseLocal.status)) {
    return spokeAfter(caseLocal.atualizadoEm) ? null : "caso_aguardando_cliente";
  }
  if (!CLOSED_ITEMS.has(caseLocal.status)) return null;
  return spokeAfter(caseLocal.encerradoEm) ? null : "caso_encerrado";
}
