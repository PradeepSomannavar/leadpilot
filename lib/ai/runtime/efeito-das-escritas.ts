/** O PREDICADO ÚNICO DO EFEITO (issue #3333): **esta ação já produziu efeito neste turno?** */

/** O que aconteceu com UMA escrita. Só `produziu_efeito` autoriza a fala a afirmar sucesso. */
import { extrairRecibosDeAgendamento, type ReciboDeAgendamento } from "./recibos-de-agendamento";

export type DesfechoDaEscrita = "produziu_efeito" | "falhou" | "incerto";

/** A leitura para quem pergunta: os três desfechos + "ninguém tentou". */
export type LeituraDoEfeito = DesfechoDaEscrita | "nao_tentada";

/**
 * O coletor do turno. Uma instância por turno/run — nunca compartilhada entre eles: o efeito
 * é do TURNO (a fala que sai agora), e um coletor de processo juntaria turnos diferentes.
 */
export interface EfeitoDasEscrituras {
  /** Chamado UMA vez por saída da ponte, com o desfecho que ela já decidiu para o audit. */
  registrar(ferramenta: string, desfecho: DesfechoDaEscrita): void;
  /** O desfecho registrado — `nao_tentada` quando nenhuma chamada daquela ferramenta saiu. */
  desfechoDe(ferramenta: string): LeituraDoEfeito;
  /** O predicado ÚNICO: `true` só quando a escrita de fato produziu efeito neste turno. */
  produziuEfeito(ferramenta: string): boolean;
  /** Invalida o comprovante anterior ANTES de uma nova mutação da agenda. */
  iniciarAgendamento(): number;
  /** A ponte publica somente o resultado real; uma chamada antiga não repõe o recibo. */
  registrarRecibosDeAgendamento(geracao: number, resultado: unknown): void;
  recibosDeAgendamento(): ReciboDeAgendamento[];
  geracaoDeAgendamento(): number;
}

/** Coletor vazio — o turno cria um; quem não tem nada a registrar pode usar este. */
export function criarEfeitoDasEscrituras(): EfeitoDasEscrituras {
  const desfechos = new Map<string, DesfechoDaEscrita>();
  let geracaoDaAgenda = 0;
  let recibos: ReciboDeAgendamento[] = [];
  return {
    registrar(ferramenta: string, desfecho: DesfechoDaEscrita): void {
      // Efeito é MONOTÔNICO (ver cabeçalho): o registro que já existe não é desfeito por
      // uma tentativa seguinte que falhou.
      if (desfechos.get(ferramenta) === "produziu_efeito") return;
      desfechos.set(ferramenta, desfecho);
    },
    desfechoDe(ferramenta: string): LeituraDoEfeito {
      return desfechos.get(ferramenta) ?? "nao_tentada";
    },
    produziuEfeito(ferramenta: string): boolean {
      return desfechos.get(ferramenta) === "produziu_efeito";
    },
    iniciarAgendamento(): number {
      recibos = [];
      return ++geracaoDaAgenda;
    },
    registrarRecibosDeAgendamento(geracao: number, resultado: unknown): void {
      if (geracao !== geracaoDaAgenda) return;
      recibos = extrairRecibosDeAgendamento(resultado);
    },
    recibosDeAgendamento(): ReciboDeAgendamento[] {
      return recibos.map((r) => ({ ...r }));
    },
    geracaoDeAgendamento(): number {
      return geracaoDaAgenda;
    },
  };
}
