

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
const credentials = credenciaisSupabaseDeTeste();
anunciarDestino("seed-automacoes-e-followups", credentials);



if (!destinoEhLocal(credentials.url) && !process.argv.includes("--permitir-remoto")) {
  console.error(
    `[seed-automacoes-e-followups] recusado: ${credentials.url} não é local, e este seed cria ` +
      "regras de automação e follow-up ATIVOS. Para gravar mesmo assim, rode de novo com " +
      "--permitir-remoto.",
  );
  process.exit(2);
}

const admin = createClient(credentials.url, credentials.serviceRole, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const TIME = 3_600_000;

interface Creds {
  org_id: string;
  users: Record<string, { id: string }>;
  crm_vivo?: { pipeline_id?: string; stage_ids?: Record<string, string> };
}

function fromNow(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}







async function seedAutomations(
  orgId: string,
  pipelineId: string | null,
  stageId: string | null,
  managerId: string,
): Promise<{ ids: Map<string, string>; criadas: number }> {
  const ids = new Map<string, string>();
  let created = 0;

  for (const rule of regrasDeDemonstracao({ pipelineId, stageId, managerId })) {
    const { data: existing } = await admin
      .from("automation_rules")
      .select("id")
      .eq("organization_id", orgId)
      .eq("name", rule.name)
      .maybeSingle();

    if (existing) {
      ids.set(rule.name, (existing as { id: string }).id);
      continue;
    }

    const { data, error } = await admin
      .from("automation_rules")
      .insert({ organization_id: orgId, is_active: true, ...rule })
      .select("id")
      .single();
    if (error) throw new Error(`regra "${rule.name}": ${error.message}`);
    ids.set(rule.name, (data as { id: string }).id);
    created += 1;
  }

  return { ids, criadas: created };
}


async function seedHistory(
  orgId: string,
  ruleIds: Map<string, string>,
  managerId: string,
): Promise<number> {
  const { count } = await admin
    .from("automation_rule_runs")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId);
  if ((count ?? 0) > 0) return 0;

  const rows = historicoDeDemonstracao(managerId).map((execution) => {
    const ruleId = ruleIds.get(execution.regra);
    if (!ruleId) throw new Error(`histórico aponta para a regra "${execution.regra}", que não foi semeada`);
    return {
      organization_id: orgId,
      rule_id: ruleId,
      status: execution.status,
      actions_result: execution.actions_result,
      created_at: fromNow(-execution.horasAtras * TIME),
    };
  });

  const { error } = await admin.from("automation_rule_runs").insert(rows);
  if (error) throw new Error(`histórico de automação: ${error.message}`);
  return rows.length;
}

// FOLLOW-UPS

const NAME_OF_FLOW = PONTEIRO_DE_DEMONSTRACAO.name;

async function seedFlow(orgId: string): Promise<{ pointerId: string; versionId: string }> {
  const { data: pointer } = await admin
    .from("followup_flow_pointers")
    .select("id, active_version_id")
    .eq("organization_id", orgId)
    .eq("name", NAME_OF_FLOW)
    .maybeSingle();

  if (pointer && (pointer as { active_version_id: string | null }).active_version_id) {
    const p = pointer as { id: string; active_version_id: string };
    return { pointerId: p.id, versionId: p.active_version_id };
  }

  const { data: version, error: errorVersion } = await admin
    .from("followup_flow_versions")
    .insert({ organization_id: orgId, graph: GRAFO_DE_DEMONSTRACAO })
    .select("id")
    .single();
  if (errorVersion) throw new Error(`versão do fluxo: ${errorVersion.message}`);
  const versionId = (version as { id: string }).id;

  if (pointer) {
    const id = (pointer as { id: string }).id;
    const { error } = await admin
      .from("followup_flow_pointers")
      .update({ status: "active", active_version_id: versionId })
      .eq("id", id)
      .eq("organization_id", orgId);
    if (error) throw new Error(`ativar ponteiro: ${error.message}`);
    return { pointerId: id, versionId };
  }

  const { data: newValue, error } = await admin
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
  return { pointerId: (newValue as { id: string }).id, versionId };
}


async function ensureContacts(orgId: string, enrollments: InscricaoDeDemonstracao[]): Promise<string[]> {
  const ids: string[] = [];
  for (const { contato: c } of enrollments) {
    const { data: existingLocal } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", orgId)
      .eq("phone_number", c.telefone)
      .maybeSingle();
    if (existingLocal) {
      ids.push((existingLocal as { id: string }).id);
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


async function seedEnrollments(
  orgId: string,
  pointerId: string,
  versionId: string,
  enrollmentsLocal: InscricaoDeDemonstracao[],
  contacts: string[],
): Promise<number> {
  const { count } = await admin
    .from("followup_enrollments")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("pointer_id", pointerId);
  if ((count ?? 0) > 0) return 0;



  const rowsLocal = enrollmentsLocal.map((enrollment, i) => ({
    organization_id: orgId,
    pointer_id: pointerId,
    version_id: versionId,
    contact_id: contacts[i]!,
    ...enrollment.estado,
  }));

  const { data, error } = await admin.from("followup_enrollments").insert(rowsLocal).select("id, contact_id");
  if (error) throw new Error(`inscrições: ${error.message}`);

  const idByContact = new Map(((data ?? []) as { id: string; contact_id: string }[]).map((e) => [e.contact_id, e.id]));
  const events = enrollmentsLocal.flatMap((enrollmentLocal, i) => {
    const enrollmentId = idByContact.get(contacts[i]!);
    if (!enrollmentId) throw new Error(`a inscrição de "${enrollmentLocal.contato.nome}" não voltou do insert`);

    return enrollmentLocal.passos(enrollmentId).map(({ origem: _origin, ...step }) => ({
      organization_id: orgId,
      enrollment_id: enrollmentId,
      ...step,
    }));
  });
  const { error: errorEvents } = await admin
    .from("followup_enrollment_events")
    .insert(events);
  if (errorEvents) throw new Error(`trilha das inscrições: ${errorEvents.message}`);

  return rowsLocal.length;
}

async function countLocal(query: PromiseLike<{ count: number | null; error: { message: string } | null }>, oThat: string) {
  const { count, error } = await query;
  if (error) throw new Error(`contar ${oThat}: ${error.message}`);
  return count ?? 0;
}





async function readState(
  orgId: string,
  ruleIds: string[],
  pointerId: string,
  createdNow: { regras: number; execucoes: number; inscricoes: number },
): Promise<EstadoDaDemonstracao> {
  const [rules, enabled, executions, enrollmentsLocal2, pointerLocal] = await Promise.all([
    countLocal(
      admin.from("automation_rules").select("id", { count: "exact", head: true }).eq("organization_id", orgId).in("id", ruleIds),
      "regras",
    ),
    countLocal(
      admin
        .from("automation_rules")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .in("id", ruleIds)
        .eq("is_active", true),
      "regras ligadas",
    ),
    countLocal(
      admin.from("automation_rule_runs").select("id", { count: "exact", head: true }).eq("organization_id", orgId).in("rule_id", ruleIds),
      "execuções",
    ),
    countLocal(
      admin.from("followup_enrollments").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("pointer_id", pointerId),
      "inscrições",
    ),
    admin.from("followup_flow_pointers").select("name, status").eq("organization_id", orgId).eq("id", pointerId).single(),
  ]);
  if (pointerLocal.error) throw new Error(`ler o fluxo: ${pointerLocal.error.message}`);
  const flow = pointerLocal.data as { name: string; status: string };

  return {
    regras: { existem: rules, ligadas: enabled, criadasAgora: createdNow.regras },
    execucoes: { existem: executions, criadasAgora: createdNow.execucoes },
    fluxo: { nome: flow.name, ativo: flow.status === "active" },
    inscricoes: { existem: enrollmentsLocal2, criadasAgora: createdNow.inscricoes },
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

  const { ids: ruleIds, criadas: rulesCreated } = await seedAutomations(orgId, pipelineId, stageId, managerId);
  const runs = await seedHistory(orgId, ruleIds, managerId);

  const { pointerId, versionId } = await seedFlow(orgId);
  const demonstration = inscricoesDeDemonstracao(Date.now(), randomUUID());
  const contactsLocal = await ensureContacts(orgId, demonstration);
  const enrollmentsLocal3 = await seedEnrollments(orgId, pointerId, versionId, demonstration, contactsLocal);

  const state = await readState(orgId, [...ruleIds.values()], pointerId, {
    regras: rulesCreated,
    execucoes: runs,
    inscricoes: enrollmentsLocal3,
  });
  console.info(textoDoResumo(state));
}

main().catch((err) => {
  console.error("❌ Seed de automações e follow-ups falhou:", err);
  process.exit(1);
});
