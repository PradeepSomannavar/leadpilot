/** A CONVERSA VIRA LEAD — o elo que faltava (spec 17 §3). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { marcaDaOrigem, origemDeCampanhaDaConversa } from "@/lib/campanhas/origem-do-lead";
import { entradaDoInboxDeclarada } from "@/lib/leads/entrada-do-inbox";

import { logger } from "@/lib/logger";
import { ORIGEM_DO_WHATSAPP } from "@/lib/channels/origem-do-negocio";

import { lerRegrasDeCliente } from "@/lib/contacts/regras-de-cliente";
import { ehContatoInterno, lerTagsInternas } from "@/lib/contacts/tags-internas";
import { ehContatoDaEquipe, lerTagsDaEquipe } from "@/lib/contacts/tags-da-equipe";
import { campanhaDeProspeccaoDaConversa, recusaSemInteresseRecente } from "@/lib/lgpd/sem-interesse";
import {
  ehIdentificadorTecnico,
  rotuloDoContato,
  SEM_NOME,
} from "@/lib/contacts/rotulo-do-contato";

import { decidirPelaVenda, lerVendaAnterior } from "./cliente-pela-venda";
import { reabrirPerdidoRecente } from "./reabrir-perdido";
import { emitLeadActivity } from "./activity-emitter";
import { removerProvaMetaLeadSubmitted } from "./prova-meta-lead-submitted";
import { metadadosDaAtribuicao, type AtribuicaoDeAnuncio } from "./atribuicao-de-anuncio";

/**
 * O rótulo que aparece no card do funil quando o lead nasceu de um clique em
 * anúncio — pedido explícito do produto:
 */
const ROTULO_DE_ANUNCIO: Record<string, string> = {
  meta_ads: "Meta_ads",
  google_ads: "Google_ads",
  // #924: a origem de site/landing page. Sem esta linha o contato fica com
  // `source = "site"` e o CARD nasce sem rótulo nenhum — o dado sobrevive no …
  site: "Website",
};

/**
 * De onde a conversa veio, para os dois pontos que precisam de um rotulo
 * legivel:
 */
export interface OrigemDoNascimento {
  /** Nome do canal para o fallback do titulo ("Novo contato pelo X"). */
  rotulo: string;
  /** Valor de `crm_leads.source` quando nao ha atribuicao de anuncio. */
  source: string;
  /** Texto curto do "porque" na atividade da timeline. */
  motivo: string;
}

// Um texto só para a origem padrão: o mesmo objeto que a ingestão usa quando
// a conversa é de WhatsApp (`lib/channels/origem-do-negocio.ts`).
const ORIGEM_PADRAO: OrigemDoNascimento = ORIGEM_DO_WHATSAPP;

/**
 * Por que um lead NÃO nasceu. Cada motivo é registrado — silêncio não distingue
 * "não devia nascer" de "falhou ao nascer", e a segunda é a que custa caro.
 */
export type MotivoSemLead =
  | "ja_existe" // o contato já tem lead aberto: um por demanda, não um por mensagem
  | "contato_bloqueado" // pediu para sair; criar oportunidade seria desrespeito registrado
  | "contato_pessoal" // marcado como pessoal (spec 21): não é oportunidade, nunca nasce
  | "contato_interno" // #2353: equipe/sócio/família/fornecedor — tag interna, não é negócio
  | "contato_da_equipe" // #3534: equipe que CONTINUA sendo atendida — não é captação
  | "sem_interesse_na_prospeccao" // D3: acabou de dizer "não tenho interesse" na conversa da prospecção
  | "sem_funil_de_entrada" // a organização não tem funil padrão — falha de configuração, visível
  | "sem_etapa" // o funil existe e não tem etapa utilizável
  | "pos_venda" // #3644: comprou dentro da janela de pós-venda — a conversa não é demanda
  // #4076: o negócio PERDIDO recente voltou a aberto — a conversa é a MESMA
  // demanda, não uma nova. Não é "nenhum card": `leadId` vem preenchido.
  | "reaberto"
  | "erro"; // qualquer falha de escrita

export type NascimentoDoLead =
  | { criado: true; leadId: string; pipelineId: string; stageId: string }
  /**
   * `leadId` só vem em `motivo: "reaberto"` (#4076): o card existia e voltou a
   * estar aberto. Quem chama NÃO deve tratá-lo como criação — o `lead.created`
   * não é emitido, porque nada nasceu.
   */
  | { criado: false; motivo: MotivoSemLead; detalhe?: string; leadId?: string };

export interface DadosDoNascimento {
  organizationId: string;
  contactId: string;
  /** conversa que originou — vai ao vínculo e ao registro. */
  conversationId: string;
  /** O ingest de mensagem entrega a linha persistida; voz continua sem este ID. */
  messageId?: string | null;
  /** nome do contato, para o título do card. */
  nomeDoContato: string | null;
  /** Rotulo/source/motivo do canal de origem -- default preserva o WhatsApp. */
  origem?: OrigemDoNascimento;
  /** Clique provado desta mensagem; só afeta o card NOVO, nunca o primeiro toque. */
  atribuicaoDaMensagem?: AtribuicaoDeAnuncio;
}

/**
 * A PRIMEIRA etapa de um funil — a de menor `position`, que é o que a ordem do
 * funil já diz. Etapas de ganho/perda ficam de fora:
 */
async function primeiraEtapa(
  db: SupabaseClient,
  organizationId: string,
  pipelineId: string,
): Promise<string | null> {
  const { data: etapa } = await db
    .from("crm_stages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("pipeline_id", pipelineId)
    .eq("is_archived", false)
    .eq("is_won", false)
    .eq("is_lost", false)
    .order("position", { ascending: true })
    .limit(1)
    .maybeSingle();

  return (etapa?.id as string | undefined) ?? null;
}

/** A etapa de entrada DECLARADA nas configurações do funil (issue #3011, fatia 1). */
export function stageDeEntradaDeclarado(settings: unknown): string | null {
  const lido = entradaDoInboxDeclarada(settings);
  // Só o `true` explícito liga — a régua de `settings.crm.cliente_pela_agenda`.
  return lido.ativa ? lido.stage_id : null;
}

/**
 * ONDE o lead nasce dentro de um funil: a etapa declarada nas configurações
 * dele, ou a primeira etapa aberta.
 */
async function etapaDeEntrada(
  db: SupabaseClient,
  organizationId: string,
  pipelineId: string,
  settings: unknown,
): Promise<string | null> {
  const declarada = stageDeEntradaDeclarado(settings);
  if (declarada) {
    const { data: etapa } = await db
      .from("crm_stages")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("pipeline_id", pipelineId)
      .eq("id", declarada)
      .eq("is_archived", false)
      .eq("is_won", false)
      .eq("is_lost", false)
      .maybeSingle();
    if (etapa?.id) return etapa.id as string;
    // A etapa declarada NÃO VALE MAIS: arquivada, apagada, de outro funil, ou
    // fechada como ganho/perdido.
    logger.warn("[nascimento-do-lead] etapa de entrada do Inbox não vale mais", {
      organizationId,
      pipelineId,
      stage_id_declarado: declarada,
    });
  }
  return primeiraEtapa(db, organizationId, pipelineId);
}

/** O funil de entrada da organização e a etapa onde o lead nasce. */
export async function funilDeEntrada(
  db: SupabaseClient,
  organizationId: string,
  /** Quem JÁ é cliente não entra pelo funil de captação. */
  ehCliente = false,
): Promise<{ pipelineId: string; stageId: string } | { erro: MotivoSemLead }> {
  if (ehCliente) {
    const { data: funilDeClientes } = await db
      .from("crm_pipelines")
      .select("id, settings")
      .eq("organization_id", organizationId)
      .eq("is_client_pipeline", true)
      .eq("is_archived", false)
      .maybeSingle();

    if (funilDeClientes) {
      const stageId = await etapaDeEntrada(
        db,
        organizationId,
        funilDeClientes.id as string,
        (funilDeClientes as { settings?: unknown }).settings,
      );
      if (stageId) return { pipelineId: funilDeClientes.id as string, stageId };
    }
  }

  const { data: funil } = await db
    .from("crm_pipelines")
    .select("id, settings")
    .eq("organization_id", organizationId)
    .eq("is_default", true)
    .eq("is_archived", false)
    .maybeSingle();

  if (!funil) return { erro: "sem_funil_de_entrada" };

  const stageId = await etapaDeEntrada(
    db,
    organizationId,
    funil.id as string,
    (funil as { settings?: unknown }).settings,
  );
  if (!stageId) return { erro: "sem_etapa" };
  return { pipelineId: funil.id as string, stageId };
}

/** O destino quando a CAMPANHA declara o funil. */
async function destinoDaCampanha(
  db: SupabaseClient,
  organizationId: string,
  pipelineId: string,
  stageId: string | null,
): Promise<{ pipelineId: string; stageId: string } | { erro: MotivoSemLead }> {
  if (stageId) return { pipelineId, stageId };
  const { data: etapa } = await db
    .from("crm_stages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("pipeline_id", pipelineId)
    .eq("is_archived", false)
    .eq("is_won", false)
    .eq("is_lost", false)
    .order("position", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!etapa) return { erro: "sem_etapa" };
  return { pipelineId, stageId: (etapa as { id: string }).id };
}

/**
 * Garante que a conversa tenha um lead. Idempotente por contato: chamar de novo
 * não cria um segundo card.
 */
export async function garantirLeadDaConversa(
  db: SupabaseClient,
  dados: DadosDoNascimento,
): Promise<NascimentoDoLead> {
  const { organizationId, contactId, conversationId } = dados;
  const origem = dados.origem ?? ORIGEM_PADRAO;

  // 1 · quem pediu para sair não vira oportunidade. O gate de envio já respeita
  // o opt-out;
  const { data: contato } = await db
    .from("contacts")
    // `first_service_at` viaja no select que JÁ existe: decidir o funil não custa
    // uma consulta a mais no caminho quente da ingestão. É por isso que o fato
    // mora numa coluna de `contacts`, e não é derivado da agenda a cada inbound.
    .select(
      "is_blocked,is_personal,display_name,name,phone_number,source,source_metadata,first_service_at,tags,consent",
    )
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();

  if (contato?.is_blocked === true) return { criado: false, motivo: "contato_bloqueado" };
  if ((contato as { is_personal?: boolean } | null)?.is_personal === true)
    return { criado: false, motivo: "contato_pessoal" };

  // 1b · #2353 · contato INTERNO (equipe, sócio, família, fornecedor) não vira
  // card.
  const tagsDoContato = (contato as { tags?: string[] } | null)?.tags ?? [];
  if (tagsDoContato.length > 0) {
    const tagsInternas = await lerTagsInternas(db, organizationId);
    if (ehContatoInterno(tagsDoContato, tagsInternas))
      return { criado: false, motivo: "contato_interno" };
    // 1c · #3534 · contato da EQUIPE (lista separada: `team_contact_tags`)
    // também não vira card — o sócio que testa o agente não é oportunidade de …
    const tagsDaEquipe = await lerTagsDaEquipe(db, organizationId);
    if (ehContatoDaEquipe(tagsDoContato, tagsDaEquipe))
      return { criado: false, motivo: "contato_da_equipe" };
  }

  // 1d · D3 · quem ACABOU de dizer "não tenho interesse" NA PROSPECÇÃO não ganha card
  // novo na mesma conversa.
  if (recusaSemInteresseRecente((contato as { consent?: unknown } | null)?.consent, Date.now())) {
    const { data: conversa } = await db
      .from("conversations")
      .select("metadata")
      .eq("organization_id", organizationId)
      .eq("id", conversationId)
      .maybeSingle();
    if (campanhaDeProspeccaoDaConversa((conversa as { metadata?: unknown } | null)?.metadata))
      return { criado: false, motivo: "sem_interesse_na_prospeccao" };
  }

  // 2 · já existe demanda aberta?
  const { data: existente } = await db
    .from("crm_leads")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .eq("status", "open")
    .limit(1)
    .maybeSingle();

  if (existente) return { criado: false, motivo: "ja_existe" };

  // 3 · onde entra
  const regras = await lerRegrasDeCliente(db, organizationId);
  const venda = regras.pelaVenda ? await lerVendaAnterior(db, organizationId, contactId) : null;
  const pelaVenda = decidirPelaVenda({
    pelaVenda: regras.pelaVenda,
    posVendaDias: regras.posVendaDias,
    venda,
  });

  // 3b · pós-venda: quem comprou ontem e escreve hoje não abre demanda nova — é
  // o "chegou certinho?".
  if (pelaVenda.posVenda) {
    logger.info("[nascimento-do-lead] pós-venda: a conversa não abre negócio", {
      organization_id: organizationId,
      contact_id: contactId,
      conversation_id: conversationId,
      venda_anterior_id: venda?.leadId,
      dias_desde_a_venda: pelaVenda.diasDesdeAVenda,
      pos_venda_dias: regras.posVendaDias,
    });
    return { criado: false, motivo: "pos_venda", detalhe: pelaVenda.motivo ?? undefined };
  }

  const ehCliente = (contato?.first_service_at != null && regras.pelaAgenda) || pelaVenda.cliente;
  // A CAMPANHA ganha do padrão quando declara funil (migration 0378):
  const origemDaCampanha = await origemDeCampanhaDaConversa(db, organizationId, conversationId);
  const destino = origemDaCampanha?.pipelineId
    ? await destinoDaCampanha(
        db,
        organizationId,
        origemDaCampanha.pipelineId,
        origemDaCampanha.stageId,
      )
    : await funilDeEntrada(db, organizationId, ehCliente);
  if ("erro" in destino) return { criado: false, motivo: destino.erro };

  // 3c · #4076 · o perdido de MINUTOS atrás não vira card vazio.
  const reaberto = await reabrirPerdidoRecente(db, {
    organizationId,
    contactId,
    conversationId,
    pipelineId: destino.pipelineId,
    stageIdDeEntrada: destino.stageId,
  });
  if (reaberto) {
    logger.info("[nascimento-do-lead] negócio perdido reaberto — a conversa é a mesma demanda", {
      organization_id: organizationId,
      contact_id: contactId,
      conversation_id: conversationId,
      lead_id: reaberto.leadId,
      pipeline_id: destino.pipelineId,
      stage_id: reaberto.stageId,
      perdido_em: reaberto.perdidoEm,
      janela_dias: reaberto.dias,
    });
    return {
      criado: false,
      motivo: "reaberto",
      detalhe: `janela de ${reaberto.dias} dias`,
      leadId: reaberto.leadId,
    };
  }

  // 4 · o card.
  const doCadastro = rotuloDoContato(contato);
  const doPayload = (dados.nomeDoContato ?? "").trim();
  const titulo =
    doCadastro !== SEM_NOME
      ? doCadastro
      : doPayload !== "" && !ehIdentificadorTecnico(doPayload)
        ? doPayload
        : // "Sem nome" serve para uma linha de lista; um card de kanban precisa
          // dizer de onde veio, senão o quadro vira uma coluna de anônimos iguais.
          `New contact via ${origem.rotulo}`;

  // De onde veio: o contato já carrega a atribuição de anúncio (gravada no
  // primeiro toque, por `fn_estampar_atribuicao_de_anuncio` — ver …
  const sourceDeOrigem = dados.atribuicaoDaMensagem?.plataforma ?? contato?.source;
  const metadataDeOrigem = dados.atribuicaoDaMensagem
    ? metadadosDaAtribuicao(dados.atribuicaoDaMensagem)
    : (contato?.source_metadata ?? {});
  const rotuloDeAnuncio = sourceDeOrigem ? ROTULO_DE_ANUNCIO[sourceDeOrigem] : undefined;

  // A origem da CAMPANHA vence a do anúncio: esta conversa nasceu porque NÓS
  // falamos com a pessoa.
  const marca = origemDaCampanha ? marcaDaOrigem(origemDaCampanha) : null;

  // ⚠️ PELA RPC, E NÃO POR INSERT DIRETO — a checagem do passo 2 não basta.
  const { data: novoId, error } = await db.rpc(
    dados.messageId ? "fn_nascer_lead_da_mensagem" : "fn_nascer_lead_da_conversa",
    {
      p_org: organizationId,
      p_contact: contactId,
      p_pipeline: destino.pipelineId,
      p_stage: destino.stageId,
      p_title: titulo,
      // A campanha ganha: quem montou a lista sabe de onde o card veio.
      p_source: marca ? marca.source : rotuloDeAnuncio ? sourceDeOrigem : origem.source,
      p_source_metadata: removerProvaMetaLeadSubmitted(
        marca ? marca.source_metadata : rotuloDeAnuncio ? metadataDeOrigem : {},
      ),
      // O ponto ao lado do título só acende se a organização cadastrar este
      // rótulo em `crm_pipelines.settings.canonical_tags` (Configurações do …
      p_tags: rotuloDeAnuncio ? [rotuloDeAnuncio] : [],
      ...(dados.messageId ? { p_message: dados.messageId, p_conversation: conversationId } : {}),
    } as never,
  );

  if (error) {
    return { criado: false, motivo: "erro", detalhe: error.message.slice(0, 120) };
  }
  // NULL não é falha: é a segunda mensagem encontrando o card que a primeira
  // criou. Mesmo desfecho do passo 2, e o mesmo motivo.
  if (!novoId) {
    return { criado: false, motivo: "ja_existe" };
  }
  const lead = { id: novoId as string };

  // 5 · o registro, pelo EMISSOR CANÔNICO — não por insert cru.
  const registro = await emitLeadActivity(db, {
    organizationId,
    leadId: lead.id as string,
    contactId,
    type: "lead_created",
    // `canal.ingest`, e não o nome da tecnologia: a doutrina de restrição de
    // canal (invariante 1) proíbe feature nomear provider — quem sabe qual é o …
    sourceModule: "canal.ingest",
    sourceId: conversationId,
    // `webhook_source` e não um "system" inventado: `actorParaAtividade` já
    // traduz esta variante para `kind:
    actor: { type: "webhook_source", id: "canal-inbound" },
    // A timeline é o ÚNICO lugar onde quem abre o card descobre por que ele
    // nasceu naquele funil.
    reason:
      pelaVenda.cliente && pelaVenda.motivo
        ? pelaVenda.motivo
        : ehCliente
          ? "a known customer wrote again"
          : origem.motivo,
    payload: {
      conversation_id: conversationId,
      cliente: ehCliente,
      // Só com a venda como fundamento: sem ela, o campo seria uma referência
      // falsa para uma "venda anterior" que não é a razão desta classificação.
      ...(pelaVenda.cliente && venda ? { venda_anterior_id: venda.leadId } : {}),
    },
  });
  if (!registro.ok) {
    // O lead existe e é o que importa; a linha da timeline falhou. Devolver erro
    // aqui faria o chamador achar que o card não nasceu — e ele nasceu.
    logger.warn("nascimento-do-lead: atividade não registrada", {
      organization_id: organizationId,
      lead_id: lead.id as string,
      error: registro.error?.slice(0, 120),
    });
  }

  // O mesmo fato que o cadastro manual já emitia (`createLeadHandler`).
  if (!dados.messageId) {
    const { error: erroEvento } = await db.rpc("emit_event", {
      p_event_type: "lead.created",
      p_entity_kind: "crm_lead",
      p_entity_id: lead.id,
      p_payload: {
        pipeline_id: destino.pipelineId,
        stage_id: destino.stageId,
        conversation_id: conversationId,
      },
      p_metadata: { source: "nascimento-da-conversa" },
      p_organization_id: organizationId,
    });
    if (erroEvento) {
      logger.warn("nascimento-do-lead: evento lead.created não emitido", {
        organization_id: organizationId,
        lead_id: lead.id as string,
        error: erroEvento.message.slice(0, 120),
      });
    }
  }

  return {
    criado: true,
    leadId: lead.id as string,
    pipelineId: destino.pipelineId,
    stageId: destino.stageId,
  };
}
