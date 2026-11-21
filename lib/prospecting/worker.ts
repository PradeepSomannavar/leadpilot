import { randomUUID } from "node:crypto";
import { audit } from "@/lib/audit";
import type pg from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { loadChannelKnobs, loadPacingState, recordSend } from "@/lib/agent-engine/pacing/store";
import {
  dayStartInTz,
  decidePacing,
  janelaDeProspeccaoAberta,
  proximaAberturaDaProspeccao,
} from "@/lib/agent-engine/pacing/engine";
import { gerarAbordagemDeFormulario } from "@/lib/agent-engine/agent/abordagem-de-formulario";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { assertServiceBoundarySupabase } from "@/lib/atendimento/origem";
import { comSaida } from "./rodape-de-saida";
import { splitForSend } from "@/lib/agent-engine/agent/split-message";
import type { Message } from "@/lib/types/messaging";
import {
  proximoEnvioDaEsteiraFria,
  tetoDiarioDaEsteiraFria,
} from "./ritmo-da-esteira-fria";
import { parseServiceBoundary } from "@/lib/atendimento/fronteira";
import { autorizarContatoParaIA } from "@/lib/ai/elegibilidade/autorizacao";
import { decidirPreGoLiveDoCanalViaSupabase } from "@/lib/ai/elegibilidade/consulta-pre-go-live";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import {
  assertProspectingContinuation,
  assertProspectingDelivery,
  vetoDoContatoAntesDaVaga,
} from "./guard";
import { instrucaoDeAbordagemFria, montarDadosDeAbordagem, estrategiaDoCandidato } from "./estrategia-site";
import {
  INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN,
  LIMITE_TENTATIVAS,
  siteEfetivo,
} from "./site-efetivo";
import { previaDoAgente } from "./previa";
import { blocoVozVendedor, personalizacaoDaOrganizacao } from "./personalizar";
import { campaignConfigSchema, type OfertaDaCampanha } from "./schema";
import { prepararCandidatos } from "./preparo";
import { provedoresQueConferemNumero } from "@/lib/channels";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { CanalReconectandoError, ProspectingError } from "./provider";
import { mensagemDaRecusaDoCanal } from "./motivo-da-pausa";
import { canalDaCampanha } from "./canal-da-campanha";
// O carimbo do pedido da prospecção: `prospecting:` — nunca `rule:` (#3072).
import { pedidoDaProspeccao } from "./pedido-da-prospeccao";
import {
  abordagensComMidiaDesde,
  prepararMidiaDaAbordagem,
  TETO_DE_LEGENDA,
  TETO_DIARIO_DE_MIDIA_POR_NUMERO,
} from "./midia-da-abordagem";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";
import {
  withProspectingLock,
  synchronizeSearch,
  validateConfig,
  prepararCandidatoNoEnvio,
  MSG_CANAL_DESCONECTADO,
  type Campaign,
  type Candidate,
} from "./store";

/**
 * Teto de mensagens FÍSICAS da abordagem fria — o mesmo do turno de conversa
 * (`MAX_SENDS_PER_TURN`, padrão 3, em `lib/agent-engine/env.ts`), que desde o …
 */
const TETO_DE_BOLHAS_DA_ABORDAGEM = 3;

/**
 * TETO DO ADIAMENTO DA RECONEXÃO (issue #3073) — quanto tempo a campanha pode
 * esperar o canal voltar ao `WORKING` antes de a espera virar PAUSA.
 */
export const TETO_DO_ADIAMENTO_MS = 30 * 60_000;

export async function sendNextCandidate(
  pool: pg.Pool,
  db: pg.PoolClient,
  admin: SupabaseClient,
  c: Campaign,
  /**
   * A pausa ENTRE bolhas, injetável para o teste (mesmo expediente do `sleep`
   * do turno). Bolhas são mensagens FÍSICAS no mesmo número:
   */
  dormir: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
) {
  const cfg = campaignConfigSchema.parse(c.config);
  // O NÚMERO da campanha: coluna (fonte da verdade desde a 9221) e `config`
  // têm de dizer o MESMO número.
  const canal = canalDaCampanha(c);
  if (!canal)
    throw new ProspectingError(
      "The campaign doesn't have a WhatsApp connection set. Pause it and start again choosing a connection.",
    );
  if (c.channel_session_id && c.channel_session_id !== cfg.channel_session_id)
    throw new ProspectingError(
      "The connection saved in the campaign differs from its settings. Pause it and start again choosing a connection.",
    );
  await validateConfig(db, c.organization_id, cfg);
  // O CANAL ESTÁ `WORKING` — a validação passou, e a espera da reconexão acabou.
  if (c.channel_down_since != null)
    await db.query(
      "update prospecting_campaigns set channel_down_since=null,updated_at=now() where organization_id=$1 and id=$2",
      [c.organization_id, c.id],
    );
  if (new Date(c.next_send_at).getTime() > Date.now()) return;
  const { knobs, numberActivatedAt } = await loadChannelKnobs(db, c.organization_id, canal);
  const now = new Date();
  // O PORTÃO DA PROSPECÇÃO: dias próprios (`prospeccao_dias`, 0642) + horas de
  // disparo — e NÃO o domingo compartilhado.
  const nextWindow = janelaDeProspeccaoAberta(now, knobs)
    ? null
    : proximaAberturaDaProspeccao(now, knobs);
  if (nextWindow) {
    await db.query(
      "update prospecting_campaigns set next_send_at=$3 where organization_id=$1 and id=$2",
      [c.organization_id, c.id, nextWindow],
    );
    return;
  }
  const pacingState = await loadPacingState(db, c.organization_id, canal, {
    now,
    timezone: knobs.timezone,
    numberActivatedAt,
  });
  const channel = (
    await db.query(
      "select daily_message_limit from channel_sessions where organization_id=$1 and id=$2 and archived_at is null",
      [c.organization_id, canal],
    )
  ).rows[0];
  if (!channel) throw new ProspectingError("Outgoing connection unavailable.");
  const pacing = decidePacing({
    now,
    knobs,
    state: pacingState,
    crmDailyLimit: channel.daily_message_limit,
    // Sem isto, o veto de domingo do portão genérico calaria a prospecção no
    // dia que os dias próprios liberaram — o atalho acima deixaria passar e o …
    prospeccao: true,
  });
  if (!pacing.allow || pacing.waitMs > 0) {
    const next = pacing.allow ? new Date(now.getTime() + pacing.waitMs) : pacing.nextAllowedAt;
    await db.query(
      "update prospecting_campaigns set next_send_at=$3 where organization_id=$1 and id=$2",
      [c.organization_id, c.id, next],
    );
    return;
  }
  // TETO, INTERVALO E AQUECIMENTO SÃO DESTE NÚMERO (issue #3896).
  const { rows: counts } = await db.query<{
    campaign: number;
    total: number;
    retry_at: Date | null;
    last_attempt: Date | null;
  }>(
    "select count(*) filter(where p.campaign_id=$2)::int as campaign,count(*)::int as total,max(p.attempted_at) as last_attempt,min(p.attempted_at)+interval '24 hours' as retry_at from prospecting_candidates p join prospecting_campaigns pc on pc.organization_id=p.organization_id and pc.id=p.campaign_id where p.organization_id=$1 and pc.channel_session_id=$3 and p.attempted_at>now()-interval '24 hours'",
    [c.organization_id, c.id, canal],
  );
  const count = counts[0]!;
  // O TETO DO WARM-UP DESTA ESTEIRA. Os degraus da casa (20 no primeiro dia)
  // foram calibrados para a esteira de RESPOSTA, onde cada saída tem uma entrada …
  const idadeEmDias = numberActivatedAt
    ? Math.floor((now.getTime() - new Date(numberActivatedAt).getTime()) / 86_400_000)
    : 0; // sem data registrada = degrau mais conservador, como o motor da casa faz
  const tetoFrio = tetoDiarioDaEsteiraFria(knobs, idadeEmDias);
  if (tetoFrio !== null && count.total >= tetoFrio) {
    await db.query(
      "update prospecting_campaigns set next_send_at=$3 where organization_id=$1 and id=$2",
      [c.organization_id, c.id, count.retry_at],
    );
    return;
  }
  if (count.campaign >= cfg.daily_limit || count.total >= 50) {
    await db.query(
      "update prospecting_campaigns set next_send_at=$3 where organization_id=$1 and id=$2",
      [c.organization_id, c.id, count.retry_at],
    );
    return;
  }
  if (count.last_attempt) {
    const next = new Date(new Date(count.last_attempt).getTime() + cfg.interval_minutes * 60000);
    if (next > now) {
      await db.query(
        "update prospecting_campaigns set next_send_at=$3 where organization_id=$1 and id=$2",
        [c.organization_id, c.id, next],
      );
      return;
    }
  }
  const queued = (
    await db.query<Candidate>(
      "select * from prospecting_candidates where organization_id=$1 and campaign_id=$2 and status='queued' order by created_at,id limit 1",
      [c.organization_id, c.id],
    )
  ).rows[0];
  if (!queued) {
    await db.query(
      "update prospecting_campaigns set status='completed',updated_at=now() where organization_id=$1 and id=$2 and status='running'",
      [c.organization_id, c.id],
    );
    return;
  }
  // A checagem do canal olha o telefone desta empresa (modo de teste, lista liberada) e vem
  // ANTES de qualquer criação:
  const preflight = await decidirPreGoLiveDoCanalViaSupabase(admin, {
    organizationId: c.organization_id,
    channelSessionId: canal,
    contactPhoneNumber: queued.phone ?? "",
  });
  if (!preflight.permite)
    // O motivo que o preflight devolve é vocabulário de código
    // (`fora_da_lista_de_teste`):
    throw new ProspectingError(mensagemDaRecusaDoCanal(preflight.motivo));
  // MODO `on_send`: a empresa está na fila, mas ainda NÃO existe no CRM — contato,
  // negócio e conversa nascem agora, na vez dela de ser abordada.
  const p =
    cfg.funnel_entry === "on_send" && !queued.conversation_id
      ? await prepararCandidatoNoEnvio(db, admin, c, cfg, queued)
      : queued;
  if (!p) return;
  // O idioma da instalação decide a PALAVRA de saída. Uma consulta por envio, no
  // mesmo caminho que já faz várias — e o envio é limitado a 1 por vez pelo …
  const locale =
    (
      await db.query<{ locale: string | null }>(
        "select locale from organizations where id=$1",
        [c.organization_id],
      )
    ).rows[0]?.locale ?? null;
  const boundary = parseServiceBoundary(p.service_boundary);
  if (!boundary || !p.contact_id || !p.conversation_id)
    // DO CANDIDATO: este não tem contato/conversa resolvidos. O próximo pode ter.
    throw new ProspectingError(
      "Outreach destination incomplete for this candidate.",
      422,
      "candidato",
    );
  // A MARCA DO CONTATO é conferida ANTES de reservar a vaga do número.
  const vetoAntes = await vetoDoContatoAntesDaVaga(admin, c.organization_id, p.contact_id);
  if (vetoAntes) {
    await db.query(
      "update prospecting_candidates set status='failed',error=$3,updated_at=now() where organization_id=$1 and id=$2 and status='queued'",
      [c.organization_id, p.id, vetoAntes],
    );
    logger.warn("[prospecting] contato vetado antes de reservar a vaga; a campanha segue", {
      organization_id: c.organization_id,
      campaign_id: c.id,
      error: vetoAntes,
    });
    return;
  }
  await db.query("begin");
  try {
    await db.query(
      "update prospecting_candidates set status='sending',attempted_at=now(),updated_at=now() where organization_id=$1 and id=$2",
      [c.organization_id, p.id],
    );
    // O agendamento leva JITTER: o intervalo exato (`now + N minutos`, sempre o
    // mesmo número de milissegundos) é cadência de robô, que é justamente o que …
    await db.query(
      "update prospecting_campaigns set next_send_at=$3 where organization_id=$1 and id=$2",
      [
        c.organization_id,
        c.id,
        proximoEnvioDaEsteiraFria(new Date(), cfg.interval_minutes, knobs),
      ],
    );
    // Reserve the shared channel budget before the external effect, including uncertain attempts.
    await recordSend(db, c.organization_id, canal, now);
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
  const guard = {
    organizationId: c.organization_id,
    candidateId: p.id,
    conversationId: p.conversation_id,
  };
  try {
    await assertProspectingDelivery(admin, guard);
    await assertServiceBoundarySupabase(admin, boundary);
    const agent = (
      await db.query<{
        published_version_id: string;
        operation_revision: number | string;
        split_messages: boolean | null;
        split_max_chars: number | null;
      }>(
        // O ESTILO DE RESPOSTA do agente mora na versão publicada (`ai_agent_versions`,
        // migration 0059), não no agente:
        "select a.published_version_id,a.operation_revision,v.split_messages,v.split_max_chars from ai_agents a left join ai_agent_versions v on v.organization_id=a.organization_id and v.id=a.published_version_id where a.organization_id=$1 and a.id=$2 and a.operation_mode='automatic' and a.paused_at is null and a.archived_at is null",
        [c.organization_id, cfg.agent_id],
      )
    ).rows[0];
    if (!agent?.published_version_id)
      throw new ProspectingError("Agent paused or without a published version.");
    // A MESMA estratégia e a MESMA prévia da tela (B1). O veredito sai de
    // `siteEfetivo` — a leitura única que `prever_abordagem` também usa — para o …
    const personalizacao = await personalizacaoDaOrganizacao(db, c.organization_id);
    const site = siteEfetivo(p.data, new Date().toISOString());
    const estrategia = site
      ? estrategiaDoCandidato(p.data, site, {
          ofertas: (cfg.ofertas ?? ["site"]) as OfertaDaCampanha[],
          nicho: c.search?.niche ?? p.data.category ?? "",
          sobrescritaVocabulario: personalizacao.vocabulario ?? null,
          status: p.status,
        })
      : null;
    // Modo "saída na 2ª": a 1ª mensagem só cumprimenta, então nada de ângulo de
    // venda — nem estratégia (na instrução) nem Auditoria/Detalhe/Rascunho (nos …
    const soCumprimenta = cfg.exit_offer !== "first_message";
    const generated = await gerarAbordagemDeFormulario(pool, llmEdgeConfigFromEnv(env), {
      tenantId: c.organization_id,
      agentId: cfg.agent_id,
      leadId: p.contact_id,
      instrucao: instrucaoDeAbordagemFria(
        cfg.instruction,
        cfg.qualification,
        blocoVozVendedor(personalizacao) || undefined,
        estrategia,
        soCumprimenta,
      ),
      origem: "Company search",
      // NÃO é `automacao`: a pessoa não entrou em funil nenhum. O prompt do
      // ramo frio é o único que proíbe afirmar preenchimento — ver blocoDeModo.
      origemDaAbordagem: "prospeccao_fria",
      // Fonte única em `montarDadosDeAbordagem` (prévia da tela bebe da mesma).
      dados: soCumprimenta
        ? montarDadosDeAbordagem(p.data, null, null)
        : montarDadosDeAbordagem(
            p.data,
            site,
            previaDoAgente(p.data, cfg.agent_id, cfg.briefing_editado_em),
          ),
    });
    if (!generated.ok)
      // DO CANDIDATO: o modelo não produziu texto para ESTES dados.
      throw new ProspectingError(
        `The AI didn't produce an approach: ${generated.reason}.`,
        422,
        "candidato",
      );
    await assertProspectingDelivery(admin, guard);
    const authorization = await autorizarContatoParaIA(admin, {
      organizationId: c.organization_id,
      contactId: p.contact_id,
      reason: `campanha:${c.id}`,
    });
    if (!authorization.ok)
      throw new ProspectingError("Couldn't prepare the handling of the reply.");
    // `ok` é "o banco respondeu"; `autorizou` é "a IA pode assumir".
    if (authorization.autorizou === false)
      throw new ProspectingError(
        "The AI can't serve this contact.",
        409,
        "candidato",
      );
    // A SAÍDA é montada aqui — não pedida ao modelo — e vai JUNTO DA PRIMEIRA
    // BOLHA quando a CAMPANHA manda oferecê-la aí (`exit_offer`, migration 0705 …
    const midiaOmitidaPeloTeto =
      cfg.midia_da_abordagem != null &&
      (await abordagensComMidiaDesde(
        db,
        c.organization_id,
        canal,
        dayStartInTz(now, knobs.timezone),
      )) >= TETO_DIARIO_DE_MIDIA_POR_NUMERO;
    if (midiaOmitidaPeloTeto)
      logger.info("[prospecting] teto diário de mídia do número atingido; a abordagem sai só com texto", {
        organization_id: c.organization_id,
        campaign_id: c.id,
        channel_session_id: canal,
        teto: TETO_DIARIO_DE_MIDIA_POR_NUMERO,
      });
    const comMidia = cfg.midia_da_abordagem != null && !midiaOmitidaPeloTeto;
    const folgaDaSaida =
      comMidia && cfg.exit_offer === "first_message"
        ? comSaida("", locale, cfg.texto_da_saida).length
        : 0;
    const tetoDaBolha = comMidia
      ? Math.min(agent.split_max_chars ?? 600, Math.max(80, TETO_DE_LEGENDA - folgaDaSaida))
      : (agent.split_max_chars ?? 600);
    const baloes = splitForSend(
      generated.texto,
      comMidia ? true : (agent.split_messages ?? false),
      tetoDaBolha,
      TETO_DE_BOLHAS_DA_ABORDAGEM,
    );
    // Texto vazio com o estilo ligado não devolve bolha nenhuma (`splitForSend` →
    // `[]`), e a abordagem fria não pode sair sem bolha nenhuma:
    if (baloes.length === 0) baloes.push("");
    // A SAÍDA ENTRA NA 1ª BOLHA SÓ QUANDO A CONFIGURAÇÃO MANDA OFERECÊ-LA JÁ NA
    // PRIMEIRA MENSAGEM.
    if (cfg.exit_offer === "first_message") baloes[0] = comSaida(baloes[0]!, locale, cfg.texto_da_saida);
    // A MÍDIA VAI JUNTO DA PRIMEIRA BOLHA — e é a MESMA mensagem física, não uma
    // segunda logo antes dela.
    const midiaPreparada = await prepararMidiaDaAbordagem(
      admin,
      comMidia ? cfg.midia_da_abordagem : null,
    );
    if (midiaPreparada && !midiaPreparada.ok) throw new ProspectingError(midiaPreparada.motivo);
    const midia = midiaPreparada && midiaPreparada.ok ? midiaPreparada : null;
    let mensagem: Message | undefined;
    let falhouEm: Message | undefined;
    /** A conversa deixou de ser fria ENTRE bolhas: a pessoa respondeu ou um humano assumiu. */
    let parouEm: string | undefined;
    /** Uma bolha DEPOIS da primeira lançou no envio (agente pausado no meio, erro transitório). */
    let lancouEm: string | undefined;
    /** Bolhas FÍSICAS confirmadas — é o "o que saiu" que a trilha registra. */
    let entregues = 0;
    for (let i = 0; i < baloes.length; i++) {
      if (i > 0) {
        // Bolhas são mensagens FÍSICAS no mesmo número: saírem juntas é a cadência
        // de robô que a detecção procura.
        await dormir(
          (knobs.throttleMs ?? 1200) + Math.floor(Math.random() * (knobs.jitterMaxMs ?? 800)),
        );
        // A guarda de PRIMEIRO CONTATO já cumpriu o papel dela na 1ª bolha (é ela
        // que recusa conversa com `last_outbound_at` — carimbo que o PRÓPRIO …
        try {
          await assertProspectingContinuation(admin, {
            organizationId: c.organization_id,
            candidateId: p.id,
            conversationId: p.conversation_id,
          });
        } catch (error) {
          parouEm =
            error instanceof ProspectingError
              ? error.message
              : "The outreach was interrupted between message bubbles.";
          break;
        }
      }
      try {
        mensagem = await sendMessageHandler(
          admin,
          {
            organization_id: c.organization_id,
            actor: { type: "ai_agent", id: p.id, agent_id: cfg.agent_id, role: "ai_operator" },
            requestId: pedidoDaProspeccao(p.id),
            serviceBoundary: boundary,
            // O RECIBO E A IDEMPOTÊNCIA do candidato moram na PRIMEIRA bolha:
            ...(i === 0
              ? { internalMessageId: p.message_id, prospectingDelivery: guard }
              : {}),
            proactiveContext: { organizationId: c.organization_id, contactId: p.contact_id },
            agentOperation: {
              organizationId: c.organization_id,
              agentId: cfg.agent_id,
              versionId: agent.published_version_id,
              revision: String(agent.operation_revision),
            },
          },
          // A 1ª bolha leva a MÍDIA junto, como LEGENDA: `type` diz ao canal o que
          // é o arquivo, `media_*` entregam o endereço assinado e o `body` continua …
          midia && i === 0
            ? {
                conversation_id: p.conversation_id,
                type: midia.tipo,
                // Legenda vazia é AUSÊNCIA de legenda, não `body: ""`: o schema do
                // envio exige `body` com pelo menos 1 caractere quando ele existe.
                ...(baloes[i] ? { body: baloes[i]! } : {}),
                media_url: midia.url,
                media_mime: midia.mime,
              }
            : {
                conversation_id: p.conversation_id,
                type: "text",
                body: baloes[i]!,
              },
        );
      } catch (error) {
        // Na 1ª bolha nada saiu: o erro segue para o `catch` de fora (candidato
        // `failed`, campanha decidida pelo tick), como antes.
        if (i === 0) throw error;
        lancouEm = "A message after the first one couldn't be sent.";
        logger.warn("[prospecting] bolha seguinte lançou no envio; a abordagem parou aqui", {
          organization_id: c.organization_id,
          campaign_id: c.id,
          candidate_id: p.id,
          sent_bubbles: entregues,
          error: error instanceof Error ? error.message : String(error),
        });
        break;
      }
      // Veto/bloqueio/falha: para aqui, como o `sendInBubbles` do turno. Não se
      // segue mandando bolha atrás de um canal que acabou de recusar.
      if (!["sent", "delivered", "read"].includes(mensagem.status)) {
        falhouEm = mensagem;
        break;
      }
      entregues++;
    }
    const sent = falhouEm === undefined && parouEm === undefined && lancouEm === undefined;
    if (falhouEm) {
      // This lane never auto-retries an uncertain send. The Inbox keeps the evidence.
      // O id é o da bolha que falhou (pode não ser a primeira).
      await db.query(
        "update messages set status='failed' where organization_id=$1 and id=$2 and status in ('queued','sending')",
        [c.organization_id, falhouEm.id ?? p.message_id],
      );
    }
    if (parouEm)
      logger.info("[prospecting] a conversa deixou de ser fria entre bolhas; a campanha segue", {
        organization_id: c.organization_id,
        campaign_id: c.id,
        candidate_id: p.id,
        sent_bubbles: entregues,
        reason: parouEm,
      });
    // A abordagem SAIU quando a PRIMEIRA bolha foi confirmada — pare o resto
    // porque a pessoa respondeu, porque o canal não confirmou uma bolha seguinte …
    const abordou = entregues > 0;
    const ehPrimeira = cfg.exit_offer === "first_message";
    await db.query(
      `update prospecting_candidates set status=$3,
        automatic_sends = case when $3 = 'sent' then 1 else automatic_sends end,
        exit_offered_at = case when $3 = 'sent' and ${ehPrimeira} then now() else exit_offered_at end,
        error=$4, updated_at=now() where organization_id=$1 and id=$2`,
      [
        c.organization_id,
        p.id,
        abordou ? "sent" : "failed",
        abordou ? null : "Sending not confirmed. Check the conversation before resending.",
      ],
    );

    /* A TRILHA DA ABORDAGEM FRIA — quem foi abordado, por qual campanha, quando. */
    void audit({
      action: "prospecting.approach_sent",
      organizationId: c.organization_id,
      bypassedRls: true,
      resourceType: "prospecting_candidate",
      resourceId: p.id,
      metadata: {
        campaign_id: c.id,
        contact_id: p.contact_id,
        conversation_id: p.conversation_id,
        agent_id: cfg.agent_id,
        channel_session_id: canal,
        sent,
        // Bolhas FÍSICAS confirmadas / bolhas em que o texto foi fatiado.
        bubbles_sent: entregues,
        bubbles_total: baloes.length,
        // A abordagem saiu COM o arquivo da campanha (#4581). Sem PII e sem o
        // endereço assinado:
        ...(midia ? { media_type: midia.tipo } : {}),
        // A campanha tem mídia, mas este número já passou do teto do dia (doc 358
        // › 2A): a abordagem saiu só com texto, e é aqui que isso fica dito.
        ...(midiaOmitidaPeloTeto
          ? { media_omitted: "teto_diario_por_numero", media_daily_cap: TETO_DIARIO_DE_MIDIA_POR_NUMERO }
          : {}),
        // Por que as seguintes não saíram, quando a conversa deixou de ser fria.
        ...(parouEm || lancouEm ? { stopped_reason: parouEm ?? lancouEm } : {}),
      },
      requestId: pedidoDaProspeccao(p.id),
    });
  } catch (error) {
    // Organização parada: a porta de saída lança ANTES de qualquer envio, então
    // o candidato não foi tentado. Volta à fila (`queued`);
    if (error instanceof OrgNaoOperanteError) {
      await db.query(
        "update prospecting_candidates set status='queued',updated_at=now() where organization_id=$1 and id=$2",
        [c.organization_id, p.id],
      );
      throw error;
    }
    await db.query(
      "update prospecting_candidates set status='failed',error=$3,updated_at=now() where organization_id=$1 and id=$2",
      [
        c.organization_id,
        p.id,
        error instanceof ProspectingError
          ? error.message
          : "The outreach was interrupted. Check the agent, the connection and the history.",
      ],
    );
    throw error;
  }
}

/**
 * Organizações com candidato esperando o PREPARO AUTOMÁTICO (B2) e SEM campanha
 * rodando nem busca ativa — as que a consulta do bloco com bloqueio não alcança …
 */
const ORGS_COM_PREPARO_PENDENTE =
  "select pc.organization_id from prospecting_campaigns pc where pc.status in ('draft','paused') " +
  "and public.fn_org_operante(pc.organization_id) " +
  "and exists (select 1 from prospecting_candidates c where c.organization_id=pc.organization_id " +
  "and c.campaign_id=pc.id and c.selected is not false and c.status in ('new','queued') and (" +
  // (a) verificação por fazer: site na web sem veredito, ou provisório já elegível a nova tentativa
  // (os interruptores da busca:
  "(coalesce(pc.search->>'avaliar_site','true') <> 'false' and " +
  "nullif(trim(c.data->>'website'), '') is not null and (c.data->'site' is null " +
  `or (coalesce((c.data->'site'->>'provisorio')::boolean, false) ` +
  `and coalesce(nullif(c.data->'site'->>'tentativas', '')::int, 0) < ${LIMITE_TENTATIVAS} ` +
  `and coalesce(nullif(c.data->'site'->>'verificado_em', '')::timestamptz, 'epoch'::timestamptz) <= now() - interval '${INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN} minutes'))) ` +
  // (b) prévia por gerar: veredito definitivo (ou sem site) e nenhuma prévia. Sem exigir agente
  // na campanha: o agente padrão da organização a atende (`config-padrao.ts`);
  "or (coalesce(pc.search->>'avaliar_site','true') <> 'false' and coalesce(pc.search->>'gerar_previa','false') = 'true' and c.data->'previa' is null " +
  "and ((c.data->'site' is not null and not coalesce((c.data->'site'->>'provisorio')::boolean, false)) " +
  "or (c.data->'site' is null and nullif(trim(c.data->>'website'), '') is null))) " +
  // (c) WhatsApp por conferir (`whatsapp.ts`): telefone sem veredito, e uma conexão
  // conectada cujo canal sabe perguntar ($1 = `provedoresQueConferemNumero()`, ou vazio …
  "or (nullif(trim(c.data->>'phone'), '') is not null and c.data->'whatsapp' is null " +
  "and exists (select 1 from channel_sessions s where s.organization_id=pc.organization_id " +
  "and s.provider = any($1::text[]) and s.status='WORKING' and s.archived_at is null)))) " +
  "group by pc.organization_id order by min(pc.updated_at) limit 20";

/** Teto de tempo do preparo de UMA organização dentro do tick. */
const PRAZO_DO_PREPARO_MS = 100_000;

export async function tickProspecting(pool: pg.Pool, admin: SupabaseClient, requestId?: string) {
  // Organização parada (suspensa, redigida, arquivada) não prospecta: a busca é
  // paga e a abordagem sai para fora.
  const { rows: organizations } = await pool.query<{ organization_id: string }>(
    "select pc.organization_id from prospecting_campaigns pc where (pc.status='running' or pc.search_status in ('starting','running')) and public.fn_org_operante(pc.organization_id) group by pc.organization_id order by min(pc.updated_at) limit 20",
  );
  // Segunda consulta, à parte (a primeira não muda): quem só tem rascunho/pausada.
  // Fail-open: se ela falhar, as organizações que já rodam seguem como antes.
  let apenasPreparo: string[] = [];
  try {
    // Módulo desligado (o padrão): lista vazia, e o ramo (c) não seleciona ninguém.
    const conferir = await moduloLigado(admin, "conferir_whatsapp");
    apenasPreparo = (
      await pool.query<{ organization_id: string }>(ORGS_COM_PREPARO_PENDENTE, [
        conferir ? provedoresQueConferemNumero() : [],
      ])
    ).rows.map((r) => r.organization_id);
  } catch (error) {
    logger.error("[prospecting] consulta das organizações a preparar falhou", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  const deadline = Date.now() + 180000;
  let processed = 0;
  for (const { organization_id: org } of organizations) {
    if (Date.now() >= deadline) break;
    try {
      await withProspectingLock(pool, org, async (db) => {
        await db.query(
          "update prospecting_campaigns set search_status='unknown',error='Busca sem confirmação. Consulte o histórico no provedor antes de repetir.',updated_at=now() where organization_id=$1 and search_status='starting' and created_at<now()-interval '2 minutes'",
          [org],
        );
        await db.query(
          "update prospecting_candidates set status='failed',error='Execução interrompida; envio não será repetido automaticamente.',updated_at=now() where organization_id=$1 and status='sending' and attempted_at<now()-interval '10 minutes'",
          [org],
        );
        const searches = (
          await db.query<Campaign>(
            "select * from prospecting_campaigns where organization_id=$1 and search_status='running' order by created_at limit 2",
            [org],
          )
        ).rows;
        for (const c of searches) {
          try {
            await synchronizeSearch(db, admin, c);
          } catch (error) {
            await db.query(
              "update prospecting_campaigns set error=$3,updated_at=now() where organization_id=$1 and id=$2",
              [
                org,
                c.id,
                error instanceof ProspectingError
                  ? error.message
                  : "Failed to look up the results. The next round will try again.",
              ],
            );
          }
        }
        // (Nada de fetch de site aqui dentro: a verificação e a prévia são do
        // `prepararCandidatos`, depois deste bloco e fora do bloqueio.) …
        const rodando = (
          await db.query<Campaign>(
            "select * from prospecting_campaigns where organization_id=$1 and status='running' order by next_send_at,id",
            [org],
          )
        ).rows;
        for (const escolhida of rodando) {
          // O PRAZO DO TICK vale dentro da organização também: com N campanhas
          // (uma por número), o laço de fora só confere entre organizações, e …
          if (Date.now() >= deadline) break;
          // RELÊ A CAMPANHA ANTES DE ENVIAR. Entre a seleção e a vez dela, o
          // operador pode ter pausado — e enviar com a linha velha seria o …
          const c = (
            await db.query<Campaign>(
              "select * from prospecting_campaigns where organization_id=$1 and status='running' and id=$2",
              [org, escolhida.id],
            )
          ).rows[0];
          if (!c) continue;
          try {
            await sendNextCandidate(pool, db, admin, c);
          } catch (error) {
            // Organização parada entre a escolha do tick e o envio (a porta de
            // saída lança `OrgNaoOperanteError`):
            if (error instanceof OrgNaoOperanteError) {
              logger.info("[prospecting] organização parada no envio; a campanha segue", {
                organization_id: org,
                campaign_id: c.id,
              });
              return;
            }
            // DE QUEM É A FALHA decide se a fila para.
            const doCandidato =
              error instanceof ProspectingError && error.escopo === "candidato";
            const motivo =
              error instanceof ProspectingError
                ? error.message
                : "Unexpected failure while sending. Check the history before resuming.";

            // TERCEIRO CASO, e o único dos três que NÃO é falha: a conexão saiu
            // de `WORKING` por instantes (reconexão).
            if (error instanceof CanalReconectandoError) {
              // O TETO (issue #3073): esperar o canal voltar TEM LIMITE.
              const desde = c.channel_down_since
                ? new Date(c.channel_down_since).getTime()
                : null;
              if (desde !== null && Date.now() - desde >= TETO_DO_ADIAMENTO_MS) {
                await db.query(
                  "update prospecting_campaigns set status='paused',error=$3,channel_down_since=null,updated_at=now() where organization_id=$1 and id=$2",
                  [org, c.id, MSG_CANAL_DESCONECTADO],
                );
                logger.warn("[prospecting] reconexão além do teto; a campanha foi pausada", {
                  organization_id: org,
                  campaign_id: c.id,
                  esperando_desde: c.channel_down_since,
                  teto_ms: TETO_DO_ADIAMENTO_MS,
                });
              } else {
                await db.query(
                  // `greatest`, como a retomada: a vaga já agendada (com o jitter da
                  // esteira fria) não é ANTECIPADA para o passo curto do adiamento.
                  "update prospecting_campaigns set next_send_at=greatest(next_send_at,$3),channel_down_since=coalesce(channel_down_since,now()),updated_at=now() where organization_id=$1 and id=$2",
                  [org, c.id, new Date(Date.now() + error.retomarEmMs)],
                );
                logger.info("[prospecting] conexão reconectando; o envio foi adiado e a campanha segue", {
                  organization_id: org,
                  campaign_id: c.id,
                  error: error.message,
                  retomar_em_ms: error.retomarEmMs,
                });
              }
            } else if (doCandidato) {
              // Marca o candidato e SEGUE: a próxima rodada pega o próximo.
              await db.query(
                "update prospecting_candidates set status='failed',error=$3,updated_at=now() where organization_id=$1 and campaign_id=$2 and status='sending'",
                [org, c.id, motivo],
              );
              logger.warn("[prospecting] candidato falhou; a campanha segue", {
                organization_id: org,
                campaign_id: c.id,
                error: motivo,
              });
            } else {
              // Vale para todos: pausar é o certo, e o erro fica na campanha
              // para a tela explicar a quem for retomar.
              await db.query(
                "update prospecting_campaigns set status='paused',error=$3,updated_at=now() where organization_id=$1 and id=$2",
                [org, c.id, motivo],
              );
            }
          }
        }
        await db.query(
          "update prospecting_campaigns set updated_at=now() where organization_id=$1 and (status='running' or search_status='running')",
          [org],
        );
        processed++;
      });
    } catch (error) {
      if (!(error instanceof ProspectingError && error.status === 409))
        logger.error("[prospecting] rodada falhou", {
          organization_id: org,
          // Era a constante "prospecting_tick_failed". O erro estava capturado
          // na variável e descartado na hora de escrever:
          error: error instanceof Error ? error.message : String(error),
        });
    }
  }
  // Fase do PREPARO, DEPOIS de todos os blocos com bloqueio: ela é a parte lenta
  // (rede + modelo) e não pode comer o prazo do tick antes de uma organização …
  const paraPreparar = [...new Set([...organizations.map((o) => o.organization_id), ...apenasPreparo])];
  for (const org of paraPreparar) {
    if (Date.now() >= deadline) break;
    try {
      await prepararCandidatos(
        pool,
        admin,
        org,
        requestId ?? randomUUID(),
        Math.min(deadline, Date.now() + PRAZO_DO_PREPARO_MS),
      );
    } catch (error) {
      logger.error("[prospecting] preparo automático falhou", {
        organization_id: org,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { processed };
}
