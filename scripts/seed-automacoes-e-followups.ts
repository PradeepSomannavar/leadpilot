/** Seed de demonstração: AUTOMAÇÕES e FOLLOW-UPS em estados variados. */

import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  historicoDeDemonstracao,
  regrasDeDemonstracao,
} from "./lib/automacoes-de-demonstracao";
import { anunciarDestino, credenciaisSupabaseDeTeste, destinoEhLocal } from "./lib/env-de-teste";
import {
  inscricoesDeDemonstracao,
  PONTEIRO_DE_DEMONSTRACAO,
  type InscricaoDeDemonstracao,
} from "./lib/followups-de-demonstracao";
import { GRAFO_DE_DEMONSTRACAO } from "./lib/grafo-de-demonstracao";
import { textoDoResumo, type EstadoDaDemonstracao } from "./lib/resumo-do-seed-de-demonstracao";

// `process.env` VENCE o `.env.local` (ver scripts/lib/env-de-teste.ts).
const credenciais = credenciaisSupabaseDeTeste();
anunciarDestino("seed-automacoes-e-followups", credenciais);

// Só a URL decide: este script fala apenas com a API do Supabase (admin client)
// e nunca abre `pg.Pool`, então o `dbUrl` não é destino dele.
if (!destinoEhLocal(credenciais.url) && !process.argv.includes("--permitir-remoto")) {
  console.error(
    `[seed-automacoes-e-followups] recusado: ${credenciais.url} não é local, e este seed cria ` +
      "regras de automação e follow-up ATIVOS. Para gravar mesmo assim, rode de novo com " +
      "--permitir-remoto.",
  );
  process.exit(2);
}

const admin = createClient(credenciais.url, credenciais.serviceRole, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const HORA = 3_600_000;

interface Creds {
  org_id: string;
  users: Record<string, { id: string }>;
  crm_vivo?: { pipeline_id?: string; stage_ids?: Record<string, string> };
}

function daqui(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}

// AUTOMAÇÕES

/**
 * As regras vêm de `scripts/lib/automacoes-de-demonstracao.ts`, onde um teste as
 * passa pelo schema da API e pelo avaliador de condições do motor.
 */
async function semearAutomacoes(
  orgId: string,
  pipelineId: string | null,
  stageId: string | null,
  managerId: string,
): Promise<{ ids: Map<string, string>; criadas: number }> {
  const ids = new Map<string, string>();
  let criadas = 0;

  for (const regra of regrasDeDemonstracao({ pipelineId, stageId, managerId })) {
    const { data: existente } = await admin
      .from("automation_rules")
      .select("id")
      .eq("organization_id", orgId)
      .eq("name", regra.name)
      .maybeSingle();

    if (existente) {
      ids.set(regra.name, (existente as { id: string }).id);
      continue;
    }

    const { data, error } = await admin
      .from("automation_rules")
      .insert({ organization_id: orgId, is_active: true, ...regra })
      .select("id")
      .single();
    if (error) throw new Error(`regra "${regra.name}": ${error.message}`);
    ids.set(regra.name, (data as { id: string }).id);
    criadas += 1;
  }

  return { ids, criadas };
}

/** Histórico com os TRÊS desfechos que a aba Atividade distingue. */
async function semearHistorico(
  orgId: string,
  ruleIds: Map<string, string>,
  managerId: string,
): Promise<number> {
  const { count } = await admin
    .from("automation_rule_runs")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId);
  if ((count ?? 0) > 0) return 0; // já semeado

  const linhas = historicoDeDemonstracao(managerId).map((execucao) => {
    const ruleId = ruleIds.get(execucao.regra);
    if (!ruleId) throw new Error(`histórico aponta para a regra "${execucao.regra}", que não foi semeada`);
    return {
      organization_id: orgId,
      rule_id: ruleId,
      status: execucao.status,
      actions_result: execucao.actions_result,
      created_at: daqui(-execucao.horasAtras * HORA),
    };
  });

  const { error } = await admin.from("automation_rule_runs").insert(linhas);
  if (error) throw new Error(`histórico de automação: ${error.message}`);
  return linhas.length;
}

// FOLLOW-UPS

const NOME_DO_FLUXO = PONTEIRO_DE_DEMONSTRACAO.name;

async function semearFluxo(orgId: string): Promise<{ pointerId: string; versionId: string }> {
  const { data: ponteiro } = await admin
    .from("followup_flow_pointers")
    .select("id, active_version_id")
    .eq("organization_id", orgId)
    .eq("name", NOME_DO_FLUXO)
    .maybeSingle();

  if (ponteiro && (ponteiro as { active_version_id: string | null }).active_version_id) {
    const p = ponteiro as { id: string; active_version_id: string };
    return { pointerId: p.id, versionId: p.active_version_id };
  }

  const { data: versao, error: erroVersao } = await admin
    .from("followup_flow_versions")
    .insert({ organization_id: orgId, graph: GRAFO_DE_DEMONSTRACAO })
    .select("id")
    .single();
  if (erroVersao) throw new Error(`versão do fluxo: ${erroVersao.message}`);
  const versionId = (versao as { id: string }).id;

  if (ponteiro) {
    const id = (ponteiro as { id: string }).id;
    const { error } = await admin
      .from("followup_flow_pointers")
      .update({ status: "active", active_version_id: versionId })
      .eq("id", id)
      .eq("organization_id", orgId);
    if (error) throw new Error(`ativar ponteiro: ${error.message}`);
    return { pointerId: id, versionId };
  }

  const { data: novo, error } = await admin
    .from("followup_flow_pointers")
    .insert({
      organization_id: orgId,
      ...PONTEIRO_DE_DEMONSTRACAO,
      status: "active",
      active_version_id: versionId,
    })
    .select("id")
    .single();
  if (error) throw new Error(`ponteiro do fluxo: ${error.message}`);
  return { pointerId: (novo as { id: string }).id, versionId };
}

/** Um contato próprio por inscrição (ver o aviso abaixo). */
async function garantirContatos(orgId: string, inscricoes: InscricaoDeDemonstracao[]): Promise<string[]> {
  const ids: string[] = [];
  for (const { contato: c } of inscricoes) {
    const { data: existente } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", orgId)
      .eq("phone_number", c.telefone)
      .maybeSingle();
    if (existente) {
      ids.push((existente as { id: string }).id);
      continue;
    }
    const { data, error } = await admin
      .from("contacts")
      .insert({ organization_id: orgId, name: c.nome, phone_number: c.telefone })
      .select("id")
      .single();
    if (error) throw new Error(`contato "${c.nome}": ${error.message}`);
    ids.push((data as { id: string }).id);
  }
  return ids;
}

/** ⚠️ UM CONTATO POR INSCRIÇÃO VIVA, E ISSO NÃO É ESTILO. */
async function semearInscricoes(
  orgId: string,
  pointerId: string,
  versionId: string,
  inscricoes: InscricaoDeDemonstracao[],
  contatos: string[],
): Promise<number> {
  const { count } = await admin
    .from("followup_enrollments")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("pointer_id", pointerId);
  if ((count ?? 0) > 0) return 0; // já semeado

  // Estado e trilha vêm de `scripts/lib/followups-de-demonstracao.ts`, onde o
  // teste os reencena com o motor de verdade:
  const linhas = inscricoes.map((inscricao, i) => ({
    organization_id: orgId,
    pointer_id: pointerId,
    version_id: versionId,
    contact_id: contatos[i]!,
    ...inscricao.estado,
  }));

  const { data, error } = await admin.from("followup_enrollments").insert(linhas).select("id, contact_id");
  if (error) throw new Error(`inscrições: ${error.message}`);

  const idPorContato = new Map(((data ?? []) as { id: string; contact_id: string }[]).map((e) => [e.contact_id, e.id]));
  const eventos = inscricoes.flatMap((inscricao, i) => {
    const enrollmentId = idPorContato.get(contatos[i]!);
    if (!enrollmentId) throw new Error(`a inscrição de "${inscricao.contato.nome}" não voltou do insert`);
    // `origem` documenta quem gravou o passo; a tabela não tem essa coluna.
    return inscricao.passos(enrollmentId).map(({ origem: _origem, ...passo }) => ({
      organization_id: orgId,
      enrollment_id: enrollmentId,
      ...passo,
    }));
  });
  const { error: erroEventos } = await admin
    .from("followup_enrollment_events")
    .insert(eventos);
  if (erroEventos) throw new Error(`trilha das inscrições: ${erroEventos.message}`);

  return linhas.length;
}

async function contar(consulta: PromiseLike<{ count: number | null; error: { message: string } | null }>, oQue: string) {
  const { count, error } = await consulta;
  if (error) throw new Error(`contar ${oQue}: ${error.message}`);
  return count ?? 0;
}

/**
 * O que EXISTE depois da rodada — relido do banco, não somado do que ela gravou.
 * Numa rodada repetida nada é criado e tudo continua lá;
 */
async function lerEstado(
  orgId: string,
  ruleIds: string[],
  pointerId: string,
  criadasAgora: { regras: number; execucoes: number; inscricoes: number },
): Promise<EstadoDaDemonstracao> {
  const [regras, ligadas, execucoes, inscricoes, ponteiro] = await Promise.all([
    contar(
      admin.from("automation_rules").select("id", { count: "exact", head: true }).eq("organization_id", orgId).in("id", ruleIds),
      "regras",
    ),
    contar(
      admin
        .from("automation_rules")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .in("id", ruleIds)
        .eq("is_active", true),
      "regras ligadas",
    ),
    contar(
      admin.from("automation_rule_runs").select("id", { count: "exact", head: true }).eq("organization_id", orgId).in("rule_id", ruleIds),
      "execuções",
    ),
    contar(
      admin.from("followup_enrollments").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("pointer_id", pointerId),
      "inscrições",
    ),
    admin.from("followup_flow_pointers").select("name, status").eq("organization_id", orgId).eq("id", pointerId).single(),
  ]);
  if (ponteiro.error) throw new Error(`ler o fluxo: ${ponteiro.error.message}`);
  const fluxo = ponteiro.data as { name: string; status: string };

  return {
    regras: { existem: regras, ligadas, criadasAgora: criadasAgora.regras },
    execucoes: { existem: execucoes, criadasAgora: criadasAgora.execucoes },
    fluxo: { nome: fluxo.name, ativo: fluxo.status === "active" },
    inscricoes: { existem: inscricoes, criadasAgora: criadasAgora.inscricoes },
  };
}

async function main(): Promise<void> {
  if (!fs.existsSync(CREDS_PATH)) {
    throw new Error(
      `${CREDS_PATH} não existe — rode scripts/seed-e2e-credentials.ts (e seed-crm-vivo.ts) antes.`,
    );
  }
  const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  const orgId = creds.org_id;
  const managerId = creds.users.manager?.id ?? creds.users.admin!.id;

  const pipelineId = creds.crm_vivo?.pipeline_id ?? null;
  const stageId = creds.crm_vivo?.stage_ids?.["primeiro_contato"] ?? null;
  if (!pipelineId) {
    console.warn(
      "[seed] sem crm_vivo em .e2e-creds.json — a regra de aniversário fica de fora " +
        "(rode scripts/seed-crm-vivo.ts antes para tê-la).",
    );
  }

  const { ids: ruleIds, criadas: regrasCriadas } = await semearAutomacoes(orgId, pipelineId, stageId, managerId);
  const runs = await semearHistorico(orgId, ruleIds, managerId);

  const { pointerId, versionId } = await semearFluxo(orgId);
  const demonstracao = inscricoesDeDemonstracao(Date.now(), randomUUID());
  const contatos = await garantirContatos(orgId, demonstracao);
  const inscricoes = await semearInscricoes(orgId, pointerId, versionId, demonstracao, contatos);

  const estado = await lerEstado(orgId, [...ruleIds.values()], pointerId, {
    regras: regrasCriadas,
    execucoes: runs,
    inscricoes,
  });
  console.info(textoDoResumo(estado));
}

main().catch((err) => {
  console.error("❌ Seed de automações e follow-ups falhou:", err);
  process.exit(1);
});
