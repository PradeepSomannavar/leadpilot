import type pg from "pg";

import { gerarAbordagemDeFormulario } from "@/lib/agent-engine/agent/abordagem-de-formulario";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { env } from "@/lib/env";
import {
  estrategiaDoCandidato,
  instrucaoDeAbordagemFria,
  montarDadosDeAbordagem,
  pontuarCandidato,
  type EstrategiaDoLead,
  type OfertaDaCampanha,
  type Pontuacao,
} from "./estrategia-site";
import {
  blocoVozVendedor,
  personalizacaoDaOrganizacao,
  type PersonalizacaoProspeccao,
} from "./personalizar";
import { chaveDaAuditoria, type PreviaSalva } from "./previa";
import { campaignConfigSchema, type Prospect } from "./schema";
import { siteEfetivo } from "./site-efetivo";

export interface LinhaParaPrevia {
  id: string;
  data: Prospect;
  status: string;
  contact_id: string | null;
  config: unknown;
  search: { niche?: string } | null;
}

/** Why no preview was produced — the route translates to 409/422; preparation only records it. */
export type MotivoSemPrevia = "auditoria_pendente" | "sem_agente" | "ia_falhou";

export type ResultadoDaPrevia =
  | {
      ok: true;
      texto: string;
      previa: PreviaSalva;
      estrategia: EstrategiaDoLead;
      score: Pontuacao;
    }
  | { ok: false; motivo: MotivoSemPrevia; detalhe?: string };

export async function gerarPreviaDoCandidato(
  pool: pg.Pool,
  org: string,
  row: LinhaParaPrevia,
  options: {
    personalizacao?: PersonalizacaoProspeccao;
  } = {},
): Promise<ResultadoDaPrevia> {
  const site = siteEfetivo(row.data, new Date().toISOString());
  if (!site) return { ok: false, motivo: "auditoria_pendente" };
  const cfg = row.config ? campaignConfigSchema.safeParse(row.config) : null;
  if (!cfg?.success || !cfg.data.agent_id) return { ok: false, motivo: "sem_agente" };

  const offers = (cfg.data.ofertas ?? ["site"]) as OfertaDaCampanha[];
  const customization = options.personalizacao ?? (await personalizacaoDaOrganizacao(pool, org));
  const strategy = estrategiaDoCandidato(row.data, site, {
    ofertas: offers,
    nicho: row.search?.niche ?? row.data.category ?? "",
    sobrescritaVocabulario: customization.vocabulario ?? null,
    status: row.status,
  });
  const generated = await gerarAbordagemDeFormulario(pool, llmEdgeConfigFromEnv(env), {
    tenantId: org,
    agentId: cfg.data.agent_id,
    leadId: row.contact_id ?? null,
    instrucao: instrucaoDeAbordagemFria(
      cfg.data.instruction,
      cfg.data.qualification,
      blocoVozVendedor(customization) || undefined,
      strategy,
      cfg.data.exit_offer !== "first_message",
    ),
    origem: "Company search",
    origemDaAbordagem: "prospeccao_fria",
    dados: montarDadosDeAbordagem(row.data, cfg.data.exit_offer !== "first_message" ? null : site),
  });
  if (!generated.ok) return { ok: false, motivo: "ia_falhou", detalhe: generated.reason };

  const score = pontuarCandidato(
    row.data.rating,
    row.data.reviews,
    site.classe,
    offers[0] ?? "site",
    site.provisorio ?? false,
  );
  const preview: PreviaSalva = {
    texto: generated.texto,
    baseada_em: chaveDaAuditoria(row.data) ?? `${site.classe}@derivado`,
    gerada_em: new Date().toISOString(),
    agente_id: cfg.data.agent_id,
    ...(cfg.data.briefing_editado_em ? { briefing_editado_em: cfg.data.briefing_editado_em } : {}),
  };
  return { ok: true, texto: generated.texto, previa: preview, estrategia: strategy, score };
}
