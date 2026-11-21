/** O CASO DA CONVERSA E A FILA DE ROTEAMENTO (issue #3717) — a regra pura. */

/** O que o worker precisa saber do caso mais recente da conversa. */
export interface CasoDaConversa {
  status: string;
  /** `agent_cases.closed_at`; só os terminais o preenchem. */
  encerradoEm: string | null;
  /** `agent_cases.updated_at`; para `awaiting_lead`, o instante do pedido ao cliente. */
  atualizadoEm?: string | null;
}

/**
 * Por que o caso tira esta conversa da fila. Os dois valores são também o
 * `reason` do `skip` em `decideRouting` e o que vai para o `metadata` do …
 */
export type MotivoDoCaso = "caso_aguardando_cliente" | "caso_encerrado";

/** A pergunta está com a EQUIPE. */
const PEDE_PESSOA = new Set(["awaiting_human", "escalated"]);
/** A pergunta está com o CLIENTE: um humano já perguntou algo e espera. */
const AGUARDANDO_CLIENTE = new Set(["awaiting_lead"]);
/** Terminais: não é dono de nada. */
const ENCERRADOS = new Set(["resolved", "cancelled"]);

function instante(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * `null` = a fila pode seguir (o caso pede uma pessoa, ou não há caso, ou o
 * status é desconhecido). Um `MotivoDoCaso` = NÃO rotule esta conversa.
 */
export function motivoParaNaoRotear(
  caso: CasoDaConversa | null | undefined,
  ultimaEntradaDoCliente: string | null | undefined,
): MotivoDoCaso | null {
  if (!caso) return null;
  if (PEDE_PESSOA.has(caso.status)) return null;
  const falouEm = instante(ultimaEntradaDoCliente);
  // Só cala a fila se o cliente NÃO falou depois do marco do caso.
  const falouDepois = (marco: string | null | undefined): boolean => {
    const desde = instante(marco);
    return desde !== null && falouEm !== null && falouEm > desde;
  };
  if (AGUARDANDO_CLIENTE.has(caso.status)) {
    return falouDepois(caso.atualizadoEm) ? null : "caso_aguardando_cliente";
  }
  if (!ENCERRADOS.has(caso.status)) return null;
  return falouDepois(caso.encerradoEm) ? null : "caso_encerrado";
}
