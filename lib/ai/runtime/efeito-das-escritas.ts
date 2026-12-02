

/** O que aconteceu com UMA escrita. Só `produziu_efeito` autoriza a fala a afirmar sucesso. */
import { extrairRecibosDeAgendamento, type ReciboDeAgendamento } from "./recibos-de-agendamento";

export type DesfechoDaEscrita = "produziu_efeito" | "falhou" | "incerto";


export type LeituraDoEfeito = DesfechoDaEscrita | "nao_tentada";

/**
 * O coletor do turno. Uma instância por turno/run — nunca compartilhada entre eles: o efeito
 * é do TURNO (a fala que sai agora), e um coletor de processo juntaria turnos diferentes.
 */
export interface EfeitoDasEscrituras {

  registrar(tool: string, outcome: DesfechoDaEscrita): void;

  desfechoDe(tool: string): LeituraDoEfeito;

  produziuEfeito(tool: string): boolean;

  iniciarAgendamento(): number;
  /** A ponte publica somente o resultado real; uma chamada antiga não repõe o recibo. */
  registrarRecibosDeAgendamento(generation: number, result: unknown): void;
  recibosDeAgendamento(): ReciboDeAgendamento[];
  geracaoDeAgendamento(): number;
}

/** Coletor vazio — o turno cria um; quem não tem nada a registrar pode usar este. */
export function criarEfeitoDasEscrituras(): EfeitoDasEscrituras {
  const outcomes = new Map<string, DesfechoDaEscrita>();
  let calendarGeneration = 0;
  let receipts: ReciboDeAgendamento[] = [];
  return {
    registrar(tool: string, outcome: DesfechoDaEscrita): void {


      if (outcomes.get(tool) === "produziu_efeito") return;
      outcomes.set(tool, outcome);
    },
    desfechoDe(tool: string): LeituraDoEfeito {
      return outcomes.get(tool) ?? "nao_tentada";
    },
    produziuEfeito(tool: string): boolean {
      return outcomes.get(tool) === "produziu_efeito";
    },
    iniciarAgendamento(): number {
      receipts = [];
      return ++calendarGeneration;
    },
    registrarRecibosDeAgendamento(generation: number, result: unknown): void {
      if (generation !== calendarGeneration) return;
      receipts = extrairRecibosDeAgendamento(result);
    },
    recibosDeAgendamento(): ReciboDeAgendamento[] {
      return receipts.map((r) => ({ ...r }));
    },
    geracaoDeAgendamento(): number {
      return calendarGeneration;
    },
  };
}
