/** O PREPARO AUTOMÁTICO DA PROSPECÇÃO (B2). */
import type pg from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { configPadraoDaOrganizacao, type ConfigPadrao } from "./config-padrao";
import { personalizacaoDaOrganizacao } from "./personalizar";
import { gerarPreviaDoCandidato } from "./previa-gerar";
import { opcoesDoPreparo } from "./opcoes-do-preparo";
import { gravarPrevia, previaPorGerar } from "./previa";
import { campaignConfigSchema, type Prospect } from "./schema";
import { enriquecerSitesPendentes } from "./site-enrich";
import {
  consultaPelaConexao,
  TETO_DE_WHATSAPP_POR_RODADA,
  verificarWhatsappPendentes,
  type ConsultaWhatsapp,
} from "./whatsapp";

/** Gasto máximo de IA por organização por rodada (a rodada é de 1 minuto). */
export const TETO_PREVIAS_POR_RODADA = 8;
const PREVIAS_EM_PARALELO = 3;
/** Falhas na rodada que interrompem a geração: evita laço de custo por minuto. */
const MAX_FALHAS_POR_RODADA = 3;
/** Candidatos de rede por organização por rodada, somadas as campanhas. */
const TETO_DE_SITES_POR_RODADA = 30;

export interface ResumoDoPreparo {
  /** Telefones conferidos no WhatsApp nesta rodada (`lib/prospecting/whatsapp.ts`). */
  whatsapp: number;
  /** Candidatos que ganharam veredito de site nesta rodada. */
  sites: number;
  /** Prévias geradas e gravadas nesta rodada. */
  previas: number;
  /** Outro tick já preparava esta organização: nada foi feito. */
  pulou: boolean;
}

type CampanhaDoPreparo = { id: string; config: unknown; search: ({ niche?: string } & Record<string, unknown>) | null };
type CandidatoDoPreparo = {
  id: string;
  data: Prospect;
  status: string;
  selected: boolean | null;
  contact_id: string | null;
};

/** O que o preparo pede de fora — trocável nos testes (a plataforma real não entra lá). */
export interface DependenciasDoPreparo {
  /** O módulo `conferir_whatsapp` (`lib/instalacao/modulos.ts`), desligado por padrão. */
  conferirWhatsapp: (admin: SupabaseClient) => Promise<boolean>;
  consultaWhatsapp: typeof consultaPelaConexao;
  dormir?: (ms: number) => Promise<void>;
}
const DEPENDENCIAS_PADRAO: DependenciasDoPreparo = {
  conferirWhatsapp: (admin) => moduloLigado(admin, "conferir_whatsapp"),
  consultaWhatsapp: consultaPelaConexao,
};

/** A chave NÃO é a do `withProspectingLock` (`prospecting:<org>`): bloqueios independentes. */
const chaveDoBloqueio = (org: string) => `prospecting:${org}:preparo`;

/**
 * Pré-filtro em SQL do que `previaPorGerar` decide em TS. Sem ele, os primeiros
 * `limit` candidatos da fila podiam ser todos "ainda sem veredito" e a fila de …
 */
const SQL_CANDIDATOS_PARA_PREVIA =
  "select id, data, status, selected, contact_id from prospecting_candidates " +
  "where organization_id=$1 and campaign_id=$2 " +
  "and selected is not false and status in ('new','queued') " +
  "and data->'previa' is null " +
  "and ((data->'site' is not null and not coalesce((data->'site'->>'provisorio')::boolean, false)) " +
  "or (data->'site' is null and nullif(trim(data->>'website'), '') is null)) " +
  "order by created_at, id limit $3";

const mensagemDe = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 200);

/**
 * `admin` só lê se o módulo `conferir_whatsapp` está ligado: a geração fala com o
 * modelo pelo `pool`.
 */
export async function prepararCandidatos(
  pool: pg.Pool,
  admin: SupabaseClient,
  org: string,
  requestId: string,
  deadline: number,
  deps: DependenciasDoPreparo = DEPENDENCIAS_PADRAO,
): Promise<ResumoDoPreparo> {
  const resumo: ResumoDoPreparo = { whatsapp: 0, sites: 0, previas: 0, pulou: false };
  const db = await pool.connect();
  let locked = false;
  let erroNoUnlock: Error | undefined;
  try {
    locked =
      (
        await db.query<{ locked: boolean }>(
          "select pg_try_advisory_lock(hashtextextended($1,0)) as locked",
          [chaveDoBloqueio(org)],
        )
      ).rows[0]?.locked === true;
    if (!locked) {
      resumo.pulou = true;
      return resumo;
    }
    await trabalhar(db, pool, admin, org, requestId, deadline, resumo, deps);
  } catch (error) {
    logger.error("[prospecting.preparo] rodada falhou", {
      organization_id: org,
      request_id: requestId,
      error: mensagemDe(error),
    });
  } finally {
    try {
      if (locked)
        await db.query("select pg_advisory_unlock(hashtextextended($1,0))", [chaveDoBloqueio(org)]);
    } catch (unlockErr) {
      // Como em `withProspectingLock` (#2624): o lock de sessão só morre com a
      // conexão.
      erroNoUnlock = unlockErr instanceof Error ? unlockErr : new Error(String(unlockErr));
    }
    db.release(erroNoUnlock);
  }
  return resumo;
}

async function trabalhar(
  db: pg.PoolClient,
  pool: pg.Pool,
  admin: SupabaseClient,
  org: string,
  requestId: string,
  deadline: number,
  resumo: ResumoDoPreparo,
  deps: DependenciasDoPreparo,
): Promise<void> {
  if (Date.now() >= deadline) return;
  // Campanha ARQUIVADA (#4359) fica fora do preparo automático: ela saiu da lista
  // porque falhou ou veio zerada, e continuar gastando auditoria de site e prévia de …
  const campanhas = (
    await db.query<CampanhaDoPreparo>(
      "select id, config, search from prospecting_campaigns where organization_id=$1 and status in ('draft','running','paused') and coalesce(config->>'arquivada_em','') = '' order by created_at desc",
      [org],
    )
  ).rows;

  // Passo 0 — o WhatsApp: o telefone da empresa tem WhatsApp? Vem ANTES de tudo
  // porque decide quem sai da lista — e quem sai não deve gastar verificação de …
  const conferir = campanhas.length > 0 && (await deps.conferirWhatsapp(admin));
  let restanteDeWhatsapp = conferir ? TETO_DE_WHATSAPP_POR_RODADA : 0;
  const consultas = new Map<string, ConsultaWhatsapp | null>();
  for (const c of campanhas) {
    if (restanteDeWhatsapp <= 0 || Date.now() >= deadline) break;
    try {
      const cfg = campaignConfigSchema.safeParse(c.config);
      const canal = cfg.success ? cfg.data.channel_session_id : null;
      if (!consultas.has(canal ?? ""))
        consultas.set(canal ?? "", await deps.consultaWhatsapp(db, org, canal));
      const consultar = consultas.get(canal ?? "");
      if (!consultar) continue;
      const r = await verificarWhatsappPendentes(
        db,
        org,
        requestId,
        deadline,
        c.id,
        restanteDeWhatsapp,
        consultar,
        deps.dormir,
      );
      resumo.whatsapp += r.verificados;
      restanteDeWhatsapp -= r.verificados;
      // Transporte fora: as outras campanhas dariam o mesmo erro nesta rodada.
      if (r.interrompida) break;
    } catch (error) {
      logger.error("[prospecting.preparo] verificação de WhatsApp falhou, seguindo", {
        organization_id: org,
        campaign_id: c.id,
        request_id: requestId,
        error: mensagemDe(error),
      });
    }
  }

  // Passo 1 — a rede: verifica os sites. De TODAS as campanhas, com ou sem agente
  // (o veredito serve à decisão de quem abordar, e a prévia só vem depois dele). …
  let restanteDeSites = TETO_DE_SITES_POR_RODADA;
  for (const c of campanhas) {
    if (restanteDeSites <= 0 || Date.now() >= deadline) break;
    // Interruptor da busca: "Avaliar o site" desligado = nenhuma rede automática.
    if (!opcoesDoPreparo(c.search).avaliarSite) continue;
    try {
      const r = await enriquecerSitesPendentes(db, org, requestId, deadline, c.id, restanteDeSites);
      resumo.sites += r.enriquecidos;
      restanteDeSites -= r.enriquecidos;
    } catch (error) {
      logger.error("[prospecting.preparo] verificação de sites falhou, seguindo", {
        organization_id: org,
        campaign_id: c.id,
        request_id: requestId,
        error: mensagemDe(error),
      });
    }
  }

  // Passo 2 — a IA: uma prévia por candidato. A campanha com agente usa o DELA;
  let padrao: ConfigPadrao | null | undefined;
  const personalizacao = await personalizacaoDaOrganizacao(db, org);
  let vagas = TETO_PREVIAS_POR_RODADA;
  let falhas = 0;
  const porCampanha: Record<string, number> = {};

  for (const c of campanhas) {
    if (vagas <= 0 || falhas >= MAX_FALHAS_POR_RODADA || Date.now() >= deadline) break;
    // Interruptor da busca: "Gerar a prévia" desligado = nenhuma IA automática; o agente
    // escreve a mensagem na hora do envio.
    if (!opcoesDoPreparo(c.search).gerarPrevia) continue;
    const cfg = campaignConfigSchema.safeParse(c.config);
    let configDaPrevia: unknown = c.config;
    if (!cfg.success || !cfg.data.agent_id) {
      if (padrao === undefined) padrao = await configPadraoDaOrganizacao(db, org);
      if (!padrao) continue;
      configDaPrevia = padrao.config;
    }

    const agoraIso = new Date().toISOString();
    const candidatos = (
      await db.query<CandidatoDoPreparo>(SQL_CANDIDATOS_PARA_PREVIA, [org, c.id, vagas])
    ).rows
      .filter((x) => previaPorGerar(x, agoraIso))
      .slice(0, vagas);

    for (let i = 0; i < candidatos.length; ) {
      if (vagas <= 0 || falhas >= MAX_FALHAS_POR_RODADA || Date.now() >= deadline) break;
      const lote = candidatos.slice(i, i + Math.min(PREVIAS_EM_PARALELO, vagas));
      i += lote.length;
      // A vaga é gasta na TENTATIVA, não no sucesso: o teto limita o custo.
      vagas -= lote.length;
      await Promise.all(
        lote.map(async (x) => {
          try {
            const r = await gerarPreviaDoCandidato(
              pool,
              org,
              {
                id: x.id,
                data: x.data,
                status: x.status,
                contact_id: x.contact_id,
                config: configDaPrevia,
                search: c.search,
              },
              { personalizacao },
            );
            if (!r.ok) {
              falhas++;
              // Só o motivo — nunca texto gerado nem dado da empresa.
              logger.warn("[prospecting.preparo] prévia não saiu, seguindo", {
                organization_id: org,
                campaign_id: c.id,
                candidate_id: x.id,
                motivo: r.motivo,
                detalhe: r.detalhe,
              });
              return;
            }
            await gravarPrevia(db, {
              organizationId: org,
              campaignId: c.id,
              candidateId: x.id,
              previa: r.previa,
            });
            resumo.previas++;
            porCampanha[c.id] = (porCampanha[c.id] ?? 0) + 1;
          } catch (error) {
            falhas++;
            logger.warn("[prospecting.preparo] prévia falhou, seguindo", {
              organization_id: org,
              campaign_id: c.id,
              candidate_id: x.id,
              error: mensagemDe(error),
            });
          }
        }),
      );
    }
  }

  // Auditado quando houve EFEITO (prévia gravada) — nunca rodada vazia. Sem o texto:
  // o que ele guarda é o rastro de "quantas, em qual campanha", que explica o gasto.
  if (resumo.previas > 0) {
    void audit({
      action: "prospecting.previews_generated",
      organizationId: org,
      bypassedRls: true,
      resourceType: "prospecting",
      resourceId: null,
      metadata: {
        geradas: resumo.previas,
        falhas,
        campaign_ids: Object.keys(porCampanha),
        por_campanha: porCampanha,
      },
      requestId,
    });
  }
}
