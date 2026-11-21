/**
 * HÁ QUEM ATENDA ESTA SESSÃO? — o portão de custo do dreno do agent-engine
 * (`lib/agent-engine/edge/crm/drain.ts`), numa função só.
 */
import type pg from "pg";

/**
 * O SQL do portão, com o número como predicado: `= $2` (o número da conversa,
 * o que o dreno pergunta) ou `is not null` (qualquer número da organização, o …
 */
function sqlDoPortao(doNumero: (coluna: string) => string, ignorarPausados: boolean): string {
  const semPausa = (agente: string): string => (ignorarPausados ? ` and ${agente}.paused_at is null` : "");
  return `select
       exists(
         select 1 from ai_agents a
         join ai_agent_versions v on v.id = a.published_version_id
         where a.organization_id = $1 and a.archived_at is null${semPausa("a")}
           and v.status = 'published' and ${doNumero("v.channel_session_id")}
       ) as tem_agente,
       exists(
         select 1 from ai_routers r
         where r.organization_id = $1 and r.is_active
           and ${doNumero("r.channel_session_id")}
           and (
             -- O fallback e os membros contam pelo que PODEM EXECUTAR, não por
             -- existirem. A versão anterior media fallback_agent_id is not null
             -- e a existência de LINHA em ai_router_members — e as duas
             -- sobrevivem a arquivar ou despublicar o agente. Um roteador cujos
             -- membros não tinham mais versão publicada continuava abrindo o
             -- portão: a organização pagava o classificador e o turno inteiro
             -- por mensagem recebida, para responder pelo genérico. A pausa
             -- pela tela NÃO limpa o ponteiro (grava só paused_at, e a versão
             -- segue publicada): só quem pede ignorarPausados a lê.
             -- O predicado aqui é o MESMO que loadConversationAgentConfigById
             -- aplica na hora de executar (agent-config.ts) — é o que garante
             -- que o portão não promete um agente que o resolvedor vai recusar.
             exists (
               select 1 from ai_agents fa
               join ai_agent_versions fv on fv.id = fa.published_version_id
               where fa.id = r.fallback_agent_id and fa.organization_id = $1
                 and fa.archived_at is null and fv.status = 'published'${semPausa("fa")}
             )
             or exists (
               select 1 from ai_router_members m
               join ai_agents ma on ma.id = m.agent_id
               join ai_agent_versions mv on mv.id = ma.published_version_id
               where m.router_id = r.id and ma.organization_id = $1
                 and ma.archived_at is null and mv.status = 'published'${semPausa("ma")}
             )
           )
       ) as tem_roteador`;
}

async function responderOPortao(
  db: Pick<pg.Pool, "query">,
  texto: string,
  parametros: string[],
): Promise<boolean | null> {
  const { rows } = await db.query<{ tem_agente: boolean; tem_roteador: boolean }>(texto, parametros);
  const cap = rows[0];
  return cap === undefined ? null : cap.tem_agente || cap.tem_roteador;
}

export async function haQuemAtendaASessao(
  db: Pick<pg.Pool, "query">,
  organizationId: string,
  channelSessionId: string,
  opcoes: { ignorarPausados?: boolean } = {},
): Promise<boolean | null> {
  return responderOPortao(
    db,
    sqlDoPortao((coluna) => `${coluna} = $2`, opcoes.ignorarPausados === true),
    [organizationId, channelSessionId],
  );
}

/**
 * HÁ QUEM ATENDA EM ALGUM NÚMERO DA ORGANIZAÇÃO, sem os pausados? — o portão
 * que o worker do Jev pede (`haQuemAtendaASessao(..., { ignorarPausados:
 */
export async function haQuemAtendaAOrganizacao(
  db: Pick<pg.Pool, "query">,
  organizationId: string,
): Promise<boolean | null> {
  return responderOPortao(db, sqlDoPortao((coluna) => `${coluna} is not null`, true), [organizationId]);
}

/**
 * As palavras de passagem (`handoff_keywords`, brutas) de todo agente que pode
 * atender esta conversa:
 */
export async function palavrasDeQuemPodeAtender(
  db: Pick<pg.Pool, "query">,
  organizationId: string,
  channelSessionId: string | null,
  conversationId: string,
): Promise<string[]> {
  const { rows } = await db.query<{ handoff_keywords: string[] | null }>(
    `select v.handoff_keywords
       from ai_agents a
       join ai_agent_versions v on v.id = a.published_version_id
      where a.organization_id = $1 and a.archived_at is null and v.status = 'published'
        and (
          v.channel_session_id = $2
          or a.id in (
            select r.fallback_agent_id from ai_routers r
             where r.organization_id = $1 and r.is_active and r.channel_session_id = $2
            union
            select m.agent_id from ai_router_members m
              join ai_routers r on r.id = m.router_id
             where r.organization_id = $1 and r.is_active and r.channel_session_id = $2
          )
          or a.id in (
            select c.agent_id from campaign_recipients cr
              join campaigns c on c.id = cr.campaign_id
             where cr.organization_id = $1 and cr.conversation_id = $3
          )
        )`,
    [organizationId, channelSessionId, conversationId],
  );
  return rows.flatMap((r) => r.handoff_keywords ?? []);
}
