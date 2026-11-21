/** Contagem e reserva da saída ("responda PARAR") na prospecção. */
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
  /** Só preenchido quando ESTE envio reservou (levaASaida === true). */
  reservadaEm: string | null;
  locale: string | null;
  /**
   * O texto de saída PRÓPRIO da campanha (`config.texto_da_saida`, #4370), ou
   * null. Opcional: vazio = a frase padrão de `rodape-de-saida.ts`.
   */
  textoDaSaida: string | null;
  /** Número automático desta mensagem para o candidato (após o incremento). */
  numeroDaMensagem: number;
}

interface LinhaContagem {
  candidato_id: string;
  campanha_id: string;
  exit_offered_at: Date | null;
  leva_a_saida: boolean;
  numero_da_mensagem: number;
  locale: string | null;
  reservada_em_texto: string | null;
  texto_da_saida: string | null;
}

/** Texto do `update` atômico que conta a mensagem e, se for a vez, reserva a saída. Params: ($1 = organization_id, $2 = conversation_id). */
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

/** Texto do `update` que desfaz a contagem e a reserva de um envio falhado. Params: ($1 = organization_id, $2 = candidato_id, $3 = reservadaEm). */
export const SQL_DESFAZER_CONTAGEM = `
    update public.prospecting_candidates
       set automatic_sends = greatest(automatic_sends - 1, 0),
           exit_offered_at = case when exit_offered_at = $3::timestamptz then null else exit_offered_at end,
           updated_at = now()
     where organization_id = $1 and id = $2
`;

/**
 * Amarra a reserva à MENSAGEM que leva o rodapé (a última física deste envio
 * cujo corpo o contém).
 */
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

/**
 * A mensagem desta intenção (job, seq) já foi guardada por uma tentativa
 * anterior:
 */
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

/** Conta este envio automático e, se for a vez, reserva a saída. */
export async function contarEnvioAutomatico(
  db: Queryable,
  org: string,
  conversationId: string,
): Promise<ContagemSaida | null> {
  const { rows } = await db.query<LinhaContagem>(SQL_CONTAR_ENVIO_AUTOMATICO, [org, conversationId]);
  const linha = rows[0];
  if (!linha) return null;
  return {
    candidatoId: linha.candidato_id,
    campanhaId: linha.campanha_id,
    levaASaida: !!linha.leva_a_saida,
    // A reserva só existe se este envio foi quem a fez. Usa o texto do Postgres
    // (com microssegundos) para que a comparação exata no desfazer não falhe.
    reservadaEm: linha.leva_a_saida ? linha.reservada_em_texto ?? null : null,
    locale: linha.locale ?? null,
    textoDaSaida: linha.texto_da_saida ?? null,
    numeroDaMensagem: linha.numero_da_mensagem,
  };
}

/** Desfaz a contagem e a reserva de um envio automático que falhou. */
export async function desfazerContagem(
  db: Queryable,
  org: string,
  candidatoId: string,
  reservadaEm: string | null,
): Promise<void> {
  await db.query(SQL_DESFAZER_CONTAGEM, [org, candidatoId, reservadaEm]);
}

export interface OpcoesDaSaida {
  db: Queryable;
  organizationId: string;
  /** null/undefined = não conta (prévia, template, conversa ausente): envia o corpo como veio. */
  conversationId: string | null | undefined;
  via: "inbound_turn" | "followup";
  /**
   * A intenção do envio no ledger: o job e o `seq` da 1ª mensagem física. É a
   * chave que faz a contagem valer uma vez por MENSAGEM e não por tentativa.
   */
  mensagem: { jobId: string; seq: number };
  avisar: (mensagem: string, contexto: Record<string, unknown>) => void;
}

/**
 * Envolve UM envio automático com a saída configurável: conta a mensagem e, se
 * for a vez, cola a saída no corpo;
 */
export async function enviarComSaidaConfiguravel(
  opcoes: OpcoesDaSaida,
  corpo: string,
  enviar: (corpo: string) => Promise<ChannelSendResult>,
): Promise<ChannelSendResult> {
  const { db, organizationId, conversationId, via, mensagem } = opcoes;
  let r: ContagemSaida | null = null;
  if (conversationId) {
    try {
      const { rows: guardada } = await db.query<{
        body: string | null;
        locale: string | null;
        texto_da_saida: string | null;
      }>(SQL_MENSAGEM_GUARDADA, [
        organizationId,
        mensagem.jobId,
        mensagem.seq,
        // A conversa é o que liga o ledger ao candidato e, por ele, à campanha
        // que tem o texto próprio da saída.
        conversationId,
      ]);
      if (guardada[0]) {
        // Reprocesso da mesma mensagem (no follow-up, o `queued` LANÇA em
        // `sendFixedOutbound` e o job cai no retry genérico da fila, que gasta …
        const { body, locale, texto_da_saida } = guardada[0];
        if (body !== null && temSaidaGravada(body, locale, texto_da_saida))
          corpo = comSaida(corpo, locale, texto_da_saida);
      } else {
        r = await contarEnvioAutomatico(db, organizationId, conversationId);
        if (r?.levaASaida) corpo = comSaida(corpo, r.locale, r.textoDaSaida);
      }
    } catch (erroContagem) {
      opcoes.avisar("automatic opt-out count failed; continuing without the opt-out", {
        error: erroContagem instanceof Error ? erroContagem.message.slice(0, 200) : String(erroContagem),
      });
    }
  }
  let resultado: ChannelSendResult;
  try {
    resultado = await enviar(corpo);
  } catch (erroEnvio) {
    if (r) await desfazerContagem(db, organizationId, r.candidatoId, r.reservadaEm).catch(() => {});
    throw erroEnvio;
  }
  if (r) {
    // A contagem vale uma vez por MENSAGEM que vai sair, não por tentativa.
    let fica = resultado.kind === "sent" || resultado.kind === "queued";
    if (fica && r.levaASaida) {
      const { rows } = await db
        .query(SQL_AMARRAR_RESERVA_A_MENSAGEM, [
          organizationId,
          mensagem.jobId,
          mensagem.seq,
          // A MESMA redação que foi para o corpo: o `strpos` acha a saída na
          // mensagem e a reserva fica amarrada a ela.
          textoDaSaidaEfetivo(r.textoDaSaida, r.locale),
          r.candidatoId,
          r.reservadaEm,
        ])
        .catch((erroAmarrar: unknown) => {
          // Reserva sem ponteiro ninguém desfaz se a mensagem falhar: o contato
          // ficaria sem saída. Desfazer erra para o lado seguro (oferecer de novo).
          opcoes.avisar("couldn't tie the opt-out to the message; the reservation is undone", {
            error: erroAmarrar instanceof Error ? erroAmarrar.message.slice(0, 200) : String(erroAmarrar),
          });
          return { rows: [] };
        });
      fica = rows.length > 0;
    }
    if (!fica) {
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
          // A auditoria diz se a saída foi escrita pelo DONO (#4370): a pergunta
          // "por que o texto é este?" tem de ter resposta no registro.
          texto_personalizado:
            textoDaSaidaEfetivo(r.textoDaSaida, r.locale) !== rodapeDeSaida(r.locale),
        },
      });
    }
  }
  return resultado;
}
