import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test } from "./helpers/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { CAMINHO_DO_TICK } from "../../lib/relogio/tarefas";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const APP_URL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  org_id: string;
}

const env = carregarEnvLocal();
const admin: SupabaseClient = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL!,
  env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } },
);

function segredoInterno(): string {
  const s = env.INTERNAL_SECRET?.trim();
  if (!s) throw new Error("INTERNAL_SECRET não encontrado no ambiente de teste");
  return s;
}

function baterNoRelogio(segredo: string): number {
  const saida = execFileSync(
    "curl",
    [
      "-sS",
      "-X",
      "POST",
      "-H",
      `Authorization: Bearer ${segredo}`,
      "-o",
      "/dev/null",
      "-w",
      "%{http_code}",
      `${APP_URL}${CAMINHO_DO_TICK}`,
    ],
    { encoding: "utf8", timeout: 90_000 },
  );
  return Number.parseInt(saida.trim(), 10);
}

/** Fluxo mínimo: espera → fim. Um enrollment vencido em `w1` deve chegar em `e1`. */
const GRAFO_MINIMO = {
  nodes: [
    {
      id: "w1",
      type: "wait",
      label: "Wait",
      position: { x: 0, y: 0 },
      config: { mode: "fixed", duration_ms: 300_000 },
    },
    {
      id: "e1",
      type: "end",
      label: "End",
      position: { x: 0, y: 0 },
      config: { outcome: "converted" },
    },
  ],
  edges: [{ id: "w1-e1", source: "w1", target: "e1", priority: 0, condition: { type: "always" } }],
};

const marca = Date.now();
let orgId = "";
let enrollmentId = "";

interface LinhaDoEnrollment {
  current_node_id: string;
  status: string;
  steps_taken: number;
  next_eval_at: string | null;
}

async function lerEnrollment(): Promise<LinhaDoEnrollment> {
  const { data, error } = await admin
    .from("followup_enrollments")
    .select("current_node_id, status, steps_taken, next_eval_at")
    .eq("id", enrollmentId)
    .single();
  if (error) throw new Error(`leitura do enrollment falhou: ${error.message}`);
  return data as LinhaDoEnrollment;
}

async function semear<T>(tabela: string, linha: Record<string, unknown>): Promise<T> {
  const { data, error } = await admin
    .from(tabela)
    .insert(linha as never)
    .select("id")
    .single();
  if (error) throw new Error(`insert em ${tabela} falhou: ${error.message}`);
  return data as T;
}

test.describe("Relógio HTTP — a batida de um cron externo faz o follow-up andar", () => {
  test.describe.configure({ mode: "serial", timeout: 180_000 });

  test.beforeAll(async () => {
    const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    orgId = creds.org_id;

    const contato = await semear<{ id: string }>("contacts", {
      organization_id: orgId,
      display_name: `Relógio E2E ${marca}`,
    });
    const versao = await semear<{ id: string }>("followup_flow_versions", {
      organization_id: orgId,
      graph: GRAFO_MINIMO,
    });
    const ponteiro = await semear<{ id: string }>("followup_flow_pointers", {
      organization_id: orgId,
      name: `Relógio E2E ${marca}`,
      status: "active",
      active_version_id: versao.id,
      handoff_policy: "pause",
      trigger_config: { kind: "manual" },
    });

    const { data: fronteiraBruta, error: erroFronteira } = await admin.rpc("fn_service_begin", {
      p_org: orgId,
      p_contact: contato.id,
    });
    if (erroFronteira) throw new Error(`fn_service_begin: ${erroFronteira.message}`);
    const bruta = fronteiraBruta as Record<string, unknown>;
    const fronteira = {
      organization_id: bruta.organization_id,
      contact_id: bruta.contact_id,
      conversation_id: bruta.conversation_id,
      service_revision: bruta.service_revision,
      demanda_id: bruta.demanda_id,
      demanda_revision: bruta.demanda_revision,
    };

    const enrollment = await semear<{ id: string }>("followup_enrollments", {
      organization_id: orgId,
      pointer_id: ponteiro.id,
      version_id: versao.id,
      contact_id: contato.id,
      conversation_id: fronteira.conversation_id,
      service_boundary: fronteira,
      current_node_id: "w1",
      status: "active",
      next_eval_at: new Date(Date.now() - 60_000).toISOString(),
    });
    enrollmentId = enrollment.id;
  });

  test.afterAll(async () => {
    if (enrollmentId) await admin.from("followup_enrollments").delete().eq("id", enrollmentId);
    await admin.from("followup_flow_pointers").delete().eq("name", `Relógio E2E ${marca}`);
    await admin.from("contacts").delete().eq("display_name", `Relógio E2E ${marca}`);
  });

  test("segredo errado é recusado — e o relógio NÃO anda", async () => {
    const antes = await lerEnrollment();
    expect(antes.current_node_id, "pré-condição: o enrollment começa parado no nó de espera").toBe(
      "w1",
    );

    const codigo = baterNoRelogio("segredo-errado-de-proposito");
    expect(codigo, "batida sem o segredo certo tem de ser recusada").toBe(403);

    // ⚠️ O 403 é SINTOMA, não a propriedade. Uma rota que respondesse 403 e
    // rodasse o tick assim mesmo passaria numa asserção só de status.
    const depois = await lerEnrollment();
    expect(
      depois,
      "a batida foi recusada mas o follow-up andou — a recusa não está protegendo nada",
    ).toEqual(antes);
  });

  test("⭐ com o segredo certo, as batidas movem o enrollment até o fim", async () => {
    const inicial = await lerEnrollment();
    expect(inicial.current_node_id, "ainda parado depois da batida recusada").toBe("w1");

    // ── batida 1: executa o `wait` e AGENDA a espera ──────────────────────
    expect(baterNoRelogio(segredoInterno()), "a batida autorizada tem de ser aceita").toBe(200);

    const agendado = await lerEnrollment();
    expect(agendado.steps_taken, "a primeira batida não executou o nó de espera").toBeGreaterThan(
      inicial.steps_taken,
    );
    expect(agendado.current_node_id, "o wait ainda não venceu — não pode ter avançado").toBe("w1");
    expect(
      new Date(agendado.next_eval_at ?? 0).getTime(),
      "a espera não foi agendada para o futuro",
    ).toBeGreaterThan(Date.now());

    // ── o tempo passa (o cron externo bate de novo, minutos depois) ───────
    const { error } = await admin
      .from("followup_enrollments")
      .update({ next_eval_at: new Date(Date.now() - 1_000).toISOString() })
      .eq("id", enrollmentId);
    if (error) throw new Error(`adiantar o relógio do fixture falhou: ${error.message}`);

    // ── batida 2: agora sim, AVANÇA ──────────────────────────────────────
    expect(baterNoRelogio(segredoInterno()), "a segunda batida tem de ser aceita").toBe(200);

    const final = await lerEnrollment();
    expect(final.current_node_id, "o fluxo não chegou ao nó final").toBe("e1");
    expect(final.steps_taken, "o segundo passo não foi contado").toBeGreaterThan(
      agendado.steps_taken,
    );
  });
});
