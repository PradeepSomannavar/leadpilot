/** O PÚBLICO DO AGENTE NO ROTEADOR (#3722, fatia 2). */
import type {
  CandidatoNoRastroDoPublico,
  RastroDoPublico,
} from './agent-config';
import {
  avaliarPublico,
  type DecisaoDoPublico,
  type FatosDoContato,
  type PublicoDoAgente,
} from './publico-do-gatilho';
import type { LoadedRouter } from './router-config';

/**
 * A leitura dos fatos do contato falhou. O turno propaga este erro em vez de
 * decidir sem os dados:
 */
export class ErroDeLeituraDoPublico extends Error {
  constructor(causa: unknown) {
    super('couldn\'t read the contact\'s facts for the agent\'s audience (#3722)');
    this.name = 'ErroDeLeituraDoPublico';
    this.cause = causa;
  }
}

/** O resultado de passar a régua do público sobre os membros do roteador. */
export interface FiltroDoPublicoNoRoteador {
  /** O roteador com só os membros elegíveis. Sem público, é o MESMO objeto. */
  router: LoadedRouter;
  /** `false` = ninguém declarou público: nada foi lido e nada mudou. */
  avaliado: boolean;
  /** Quantos membros o público barrou. */
  barrados: number;
  /** Quantos membros seguem elegíveis. */
  elegiveis: number;
  /**
   * O rastro no MESMO formato do número (`RastroDoPublico`), com
   * `origem: 'roteador'`.
   */
  rastro: RastroDoPublico | null;
}

function candidato(
  agentId: string,
  agentName: string | undefined,
  posicao: number,
  publico: PublicoDoAgente | null,
  decisao: DecisaoDoPublico | null,
): CandidatoNoRastroDoPublico {
  return {
    agentId,
    agentName: agentName ?? agentId,
    posicao,
    pausado: false,
    semPublico: publico === null,
    decisao,
  };
}

/** Filtra os membros do roteador pelo público deste contato. */
export async function filtrarMembrosPeloPublico(
  router: LoadedRouter,
  lerFatos: () => Promise<FatosDoContato>,
): Promise<FiltroDoPublicoNoRoteador> {
  const algumDeclarou = router.members.some((m) => m.publico != null);
  if (!algumDeclarou) {
    // Nenhuma leitura, nenhum log, nenhuma mudança: o turno de hoje.
    return { router, avaliado: false, barrados: 0, elegiveis: router.members.length, rastro: null };
  }

  let fatos: FatosDoContato;
  try {
    fatos = await lerFatos();
  } catch (causa) {
    // Erro de LEITURA falha FECHADO: sobe tipado para o turno re-lançar e a
    // fila re-tentar. Um `lerFatos` que já veio tipado não é reembrulhado.
    throw causa instanceof ErroDeLeituraDoPublico ? causa : new ErroDeLeituraDoPublico(causa);
  }
  const decisoes: Array<DecisaoDoPublico | null> = router.members.map((m) =>
    m.publico == null ? null : avaliarPublico(m.publico, fatos),
  );
  const membros = router.members.filter((_, i) => decisoes[i]?.passa !== false);
  const barrados = decisoes.filter((d) => d?.passa === false).length;

  return {
    router: { ...router, members: membros },
    avaliado: true,
    barrados,
    elegiveis: membros.length,
    rastro: {
      contatoAvaliado: true,
      // A escolha de QUEM atende é do classificador e acontece depois; o
      // `resolve-turn-agent.ts` preenche o vencedor quando o resultado sai.
      escolhidoAgentId: null,
      origem: 'roteador',
      barrados,
      candidatos: router.members.map((m, i) =>
        candidato(m.agentId, m.agentName, i, m.publico ?? null, decisoes[i] ?? null),
      ),
    },
  };
}

/**
 * A régua sobre UM agente fora da lista de membros — hoje, o fallback do
 * roteador.
 */
export async function avaliarAgentePeloPublico(
  agentId: string,
  agentName: string | undefined,
  publico: PublicoDoAgente | null | undefined,
  lerFatos: () => Promise<FatosDoContato>,
  posicao: number,
): Promise<CandidatoNoRastroDoPublico | null> {
  if (publico == null) return null;
  const fatos = await lerFatos();
  return candidato(agentId, agentName, posicao, publico, avaliarPublico(publico, fatos));
}
