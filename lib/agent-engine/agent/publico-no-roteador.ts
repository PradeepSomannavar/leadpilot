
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


export class ErroDeLeituraDoPublico extends Error {
  constructor(causeLocal: unknown) {
    super('couldn\'t read the contact\'s facts for the agent\'s audience (#3722)');
    this.name = 'ErroDeLeituraDoPublico';
    this.cause = causeLocal;
  }
}


export interface FiltroDoPublicoNoRoteador {

  router: LoadedRouter;

  avaliado: boolean;

  barrados: number;

  elegiveis: number;

  rastro: RastroDoPublico | null;
}

function candidate(
  agentId: string,
  agentName: string | undefined,
  position: number,
  audience: PublicoDoAgente | null,
  decision: DecisaoDoPublico | null,
): CandidatoNoRastroDoPublico {
  return {
    agentId,
    agentName: agentName ?? agentId,
    posicao: position,
    pausado: false,
    semPublico: audience === null,
    decisao: decision,
  };
}


export async function filtrarMembrosPeloPublico(
  router: LoadedRouter,
  readFacts: () => Promise<FatosDoContato>,
): Promise<FiltroDoPublicoNoRoteador> {
  const someDeclared = router.members.some((m) => m.publico != null);
  if (!someDeclared) {

    return { router, avaliado: false, barrados: 0, elegiveis: router.members.length, rastro: null };
  }

  let facts: FatosDoContato;
  try {
    facts = await readFacts();
  } catch (causeLocal2) {


    throw causeLocal2 instanceof ErroDeLeituraDoPublico ? causeLocal2 : new ErroDeLeituraDoPublico(causeLocal2);
  }
  const decisions: Array<DecisaoDoPublico | null> = router.members.map((m) =>
    m.publico == null ? null : avaliarPublico(m.publico, facts),
  );
  const membersLocal = router.members.filter((_, i) => decisions[i]?.passa !== false);
  const blocked = decisions.filter((d) => d?.passa === false).length;

  return {
    router: { ...router, members: membersLocal },
    avaliado: true,
    barrados: blocked,
    elegiveis: membersLocal.length,
    rastro: {
      contatoAvaliado: true,


      escolhidoAgentId: null,
      origem: 'roteador',
      barrados: blocked,
      candidatos: router.members.map((m, i) =>
        candidate(m.agentId, m.agentName, i, m.publico ?? null, decisions[i] ?? null),
      ),
    },
  };
}


export async function avaliarAgentePeloPublico(
  agentId: string,
  agentName: string | undefined,
  audienceLocal: PublicoDoAgente | null | undefined,
  readFactsLocal: () => Promise<FatosDoContato>,
  positionLocal: number,
): Promise<CandidatoNoRastroDoPublico | null> {
  if (audienceLocal == null) return null;
  const factsLocal = await readFactsLocal();
  return candidate(agentId, agentName, positionLocal, audienceLocal, avaliarPublico(audienceLocal, factsLocal));
}
