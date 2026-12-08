
import type {
  AudienceTraceCandidate,
  AudienceTrace,
} from './agent-config';
import {
  evaluateAudience,
  type AudienceDecision,
  type ContactFacts,
  type AgentAudience,
} from './publico-do-gatilho';
import type { LoadedRouter } from './router-config';


export class AudienceReadError extends Error {
  constructor(causeLocal: unknown) {
    super('couldn\'t read the contact\'s facts for the agent\'s audience (#3722)');
    this.name = 'ErroDeLeituraDoPublico';
    this.cause = causeLocal;
  }
}


export interface RouterAudienceFilter {

  router: LoadedRouter;

  avaliado: boolean;

  barrados: number;

  elegiveis: number;

  rastro: AudienceTrace | null;
}

function candidate(
  agentId: string,
  agentName: string | undefined,
  position: number,
  audience: AgentAudience | null,
  decision: AudienceDecision | null,
): AudienceTraceCandidate {
  return {
    agentId,
    agentName: agentName ?? agentId,
    posicao: position,
    pausado: false,
    semPublico: audience === null,
    decisao: decision,
  };
}


export async function filterMembersByAudience(
  router: LoadedRouter,
  readFacts: () => Promise<ContactFacts>,
): Promise<RouterAudienceFilter> {
  const someDeclared = router.members.some((m) => m.publico != null);
  if (!someDeclared) {

    return { router, avaliado: false, barrados: 0, elegiveis: router.members.length, rastro: null };
  }

  let facts: ContactFacts;
  try {
    facts = await readFacts();
  } catch (causeLocal2) {


    throw causeLocal2 instanceof AudienceReadError ? causeLocal2 : new AudienceReadError(causeLocal2);
  }
  const decisions: Array<AudienceDecision | null> = router.members.map((m) =>
    m.publico == null ? null : evaluateAudience(m.publico, facts),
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


export async function evaluateAgentByAudience(
  agentId: string,
  agentName: string | undefined,
  audienceLocal: AgentAudience | null | undefined,
  readFactsLocal: () => Promise<ContactFacts>,
  positionLocal: number,
): Promise<AudienceTraceCandidate | null> {
  if (audienceLocal == null) return null;
  const factsLocal = await readFactsLocal();
  return candidate(agentId, agentName, positionLocal, audienceLocal, evaluateAudience(audienceLocal, factsLocal));
}
