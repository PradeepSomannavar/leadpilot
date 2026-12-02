import { audit } from "@/lib/audit";
import type { ChannelSendResult } from "@/lib/agent-engine/channel-adapter";
import type { Queryable } from "@/lib/agent-engine/queue/queue";
import {
  comSaida,
  rodapeDeSaida,
  temSaidaGravada,
  textoDaSaidaEfetivo,
} from "@/lib/prospecting/rodape-de-saida";

export interface ContagemSaida {
  candidatoId: string;
  campanhaId: string;
  levaASaida: boolean;
  reservadaEm: string | null;
  locale: string | null;
  textoDaSaida: string | null;
  numeroDaMensagem: number;
}

interface RowCount {
  candidato_id: string;
  campanha_id: string;
  exit_offered_at: Date | null;
  leva_a_saida: boolean;
  numero_da_mensagem: number;
  locale: string | null;
  reservada_em_texto: string | null;
  texto_da_saida: string | null;
}

export const SQL_CONTAR_ENVIO_AUTOMATICO = `
    with antes as (
      select id, campaign_id, exit_offered_at
      from public.prospecting_candidates
      where organization_id = $1 and conversation_id = $2
        and status in ('sending', 'sent')
      for update
    )
    update public.prospecting_candidates p
       set automatic_sends = p.automatic_sends + 1,
           exit_offered_at = case
             when p.exit_offered_at is null
              and p.automatic_sends + 1 >= (case c.config->>'exit_offer'
                                              when 'second_message' then 2 end)
             then now() else p.exit_offered_at end,
           updated_at = now()
      from public.prospecting_campaigns c, antes
     where p.organization_id = $1
       and p.conversation_id = $2
       and p.status in ('sending', 'sent')
       and antes.id = p.id
       and c.organization_id = p.organization_id
       and c.id = p.campaign_id
       and c.config->>'exit_offer' = 'second_message'
    returning p.id as candidato_id,
              p.campaign_id as campanha_id,
              p.exit_offered_at,
              (antes.exit_offered_at is null and p.exit_offered_at is not null) as leva_a_saida,
              p.automatic_sends as numero_da_mensagem,
              (select o.locale from public.organizations o where o.id = $1) as locale,
              p.exit_offered_at::text as reservada_em_texto,
              -- O texto da saída vem da CAMPANHA (#4370), na MESMA consulta que
              -- já decide se este envio leva a saída: quem reserva é quem lê a
              -- redação, e as duas coisas não podem divergir por um round-trip.
              c.config->>'texto_da_saida' as texto_da_saida
`;

export const SQL_DESFAZER_CONTAGEM = `
    update public.prospecting_candidates
       set automatic_sends = greatest(automatic_sends - 1, 0),
           exit_offered_at = case when exit_offered_at = $3::timestamptz then null else exit_offered_at end,
           updated_at = now()
     where organization_id = $1 and id = $2
`;

export const SQL_AMARRAR_RESERVA_A_MENSAGEM = `
    with alvo as (
      select m.id, m.status
        from public.send_ledger l
        join public.messages m on m.organization_id = l.organization_id and m.id = l.crm_message_id
       where l.organization_id = $1 and l.job_id = $2 and l.seq >= $3
         and strpos(lower(coalesce(m.body, '')), lower($4)) > 0
       order by l.seq desc
       limit 1
       for update of m
    )
    update public.prospecting_candidates p
       set exit_offer_message_id = alvo.id
      from alvo
     where p.organization_id = $1 and p.id = $5
       and p.exit_offered_at = $6::timestamptz
       and alvo.status <> 'failed'
    returning p.id
`;

export const SQL_MENSAGEM_GUARDADA = `
    select m.body, o.locale,
           -- O texto PRÓPRIO da campanha (#4370) vem junto: o reprocesso tem de
           -- repetir a MESMA redação que a tentativa anterior usou, e não trocar
           -- o texto do dono pela frase padrão no meio do caminho.
           (select c.config->>'texto_da_saida'
              from public.prospecting_candidates p
              join public.prospecting_campaigns c
                on c.organization_id = p.organization_id and c.id = p.campaign_id
             where p.organization_id = l.organization_id
               and p.conversation_id = $4
               and p.status in ('sending', 'sent')
             limit 1) as texto_da_saida
      from public.send_ledger l
      join public.organizations o on o.id = l.organization_id
      left join public.messages m on m.organization_id = l.organization_id and m.id = l.crm_message_id
     where l.organization_id = $1 and l.job_id = $2 and l.seq = $3
       and l.status in ('queued', 'accepted')
`;

export async function contarEnvioAutomatico(
  db: Queryable,
  org: string,
  conversationId: string,
): Promise<ContagemSaida | null> {
  const { rows } = await db.query<RowCount>(SQL_CONTAR_ENVIO_AUTOMATICO, [org, conversationId]);
  const row = rows[0];
  if (!row) return null;
  return {
    candidatoId: row.candidato_id,
    campanhaId: row.campanha_id,
    levaASaida: !!row.leva_a_saida,
    reservadaEm: row.leva_a_saida ? row.reservada_em_texto ?? null : null,
    locale: row.locale ?? null,
    textoDaSaida: row.texto_da_saida ?? null,
    numeroDaMensagem: row.numero_da_mensagem,
  };
}

export async function desfazerContagem(
  db: Queryable,
  org: string,
  candidateId: string,
  reservedIn: string | null,
): Promise<void> {
  await db.query(SQL_DESFAZER_CONTAGEM, [org, candidateId, reservedIn]);
}

export interface OpcoesDaSaida {
  db: Queryable;
  organizationId: string;
  conversationId: string | null | undefined;
  via: "inbound_turn" | "followup";
  mensagem: { jobId: string; seq: number };
  avisar: (message: string, context: Record<string, unknown>) => void;
}

export async function enviarComSaidaConfiguravel(
  options: OpcoesDaSaida,
  bodyLocal: string,
  send: (bodyLocal2: string) => Promise<ChannelSendResult>,
): Promise<ChannelSendResult> {
  const { db, organizationId, conversationId, via, mensagem: message } = options;
  let r: ContagemSaida | null = null;
  if (conversationId) {
    try {
      const { rows: stored } = await db.query<{
        body: string | null;
        locale: string | null;
        texto_da_saida: string | null;
      }>(SQL_MENSAGEM_GUARDADA, [
        organizationId,
        message.jobId,
        message.seq,
        conversationId,
      ]);
      if (stored[0]) {
        const { body, locale, texto_da_saida: textOfOutput } = stored[0];
        if (body !== null && temSaidaGravada(body, locale, textOfOutput))
          bodyLocal = comSaida(bodyLocal, locale, textOfOutput);
      } else {
        r = await contarEnvioAutomatico(db, organizationId, conversationId);
        if (r?.levaASaida) bodyLocal = comSaida(bodyLocal, r.locale, r.textoDaSaida);
      }
    } catch (errorCount) {
      options.avisar("automatic opt-out count failed; continuing without the opt-out", {
        error: errorCount instanceof Error ? errorCount.message.slice(0, 200) : String(errorCount),
      });
    }
  }
  let result: ChannelSendResult;
  try {
    result = await send(bodyLocal);
  } catch (errorSending) {
    if (r) await desfazerContagem(db, organizationId, r.candidatoId, r.reservadaEm).catch(() => {});
    throw errorSending;
  }
  if (r) {
    let stays = result.kind === "sent" || result.kind === "queued";
    if (stays && r.levaASaida) {
      const { rows } = await db
        .query(SQL_AMARRAR_RESERVA_A_MENSAGEM, [
          organizationId,
          message.jobId,
          message.seq,
          textoDaSaidaEfetivo(r.textoDaSaida, r.locale),
          r.candidatoId,
          r.reservadaEm,
        ])
        .catch((errorBind: unknown) => {
          options.avisar("couldn't tie the opt-out to the message; the reservation is undone", {
            error: errorBind instanceof Error ? errorBind.message.slice(0, 200) : String(errorBind),
          });
          return { rows: [] };
        });
      stays = rows.length > 0;
    }
    if (!stays) {
      await desfazerContagem(db, organizationId, r.candidatoId, r.reservadaEm).catch(() => {});
    } else if (r.levaASaida) {
      void audit({
        action: "prospecting.exit_offered",
        organizationId,
        bypassedRls: true,
        resourceType: "prospecting_candidate",
        resourceId: r.candidatoId,
        metadata: {
          campaign_id: r.campanhaId,
          conversation_id: conversationId,
          message_number: r.numeroDaMensagem,
          via,
          texto_personalizado:
            textoDaSaidaEfetivo(r.textoDaSaida, r.locale) !== rodapeDeSaida(r.locale),
        },
      });
    }
  }
  return result;
}
