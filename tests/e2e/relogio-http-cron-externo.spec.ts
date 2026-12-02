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

function secretInternal(): string {
  const s = env.INTERNAL_SECRET?.trim();
  if (!s) throw new Error("INTERNAL_SECRET não encontrado no ambiente de teste");
  return s;
}

function beatInClock(secret: string): number {
  const saida = execFileSync(
    "curl",
    [
      "-sS",
      "-X",
      "POST",
      "-H",
      `Authorization: Bearer ${secret}`,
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

const GRAPH_MINIMUM = {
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

const brand = Date.now();
let orgId = "";
let enrollmentId = "";

interface RowOfEnrollment {
  current_node_id: string;
  status: string;
  steps_taken: number;
  next_eval_at: string | null;
}

async function readEnrollment(): Promise<RowOfEnrollment> {
  const { data: date, error } = await admin
    .from("followup_enrollments")
    .select("current_node_id, status, steps_taken, next_eval_at")
    .eq("id", enrollmentId)
    .single();
  if (error) throw new Error(`leitura do enrollment falhou: ${error.message}`);
  return date as RowOfEnrollment;
}

async function seed<T>(table: string, row: Record<string, unknown>): Promise<T> {
  const { data: date, error } = await admin
    .from(table)
    .insert(row as never)
    .select("id")
    .single();
  if (error) throw new Error(`insert em ${table} falhou: ${error.message}`);
  return date as T;
}

test.describe("HTTP clock — hitting an external cron makes the follow-up tick", () => {
  test.describe.configure({ mode: "serial", timeout: 180_000 });

  test.beforeAll(async () => {
    const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    orgId = creds.org_id;

    const contact = await seed<{ id: string }>("contacts", {
      organization_id: orgId,
      display_name: `Relógio E2E ${brand}`,
    });
    const version = await seed<{ id: string }>("followup_flow_versions", {
      organization_id: orgId,
      graph: GRAPH_MINIMUM,
    });
    const pointer = await seed<{ id: string }>("followup_flow_pointers", {
      organization_id: orgId,
      name: `Relógio E2E ${brand}`,
      status: "active",
      active_version_id: version.id,
      handoff_policy: "pause",
      trigger_config: { kind: "manual" },
    });

    const { data: boundaryBruta, error: errorBoundary } = await admin.rpc("fn_service_begin", {
      p_org: orgId,
      p_contact: contact.id,
    });
    if (errorBoundary) throw new Error(`fn_service_begin: ${errorBoundary.message}`);
    const bruta = boundaryBruta as Record<string, unknown>;
    const boundary = {
      organization_id: bruta.organization_id,
      contact_id: bruta.contact_id,
      conversation_id: bruta.conversation_id,
      service_revision: bruta.service_revision,
      demanda_id: bruta.demanda_id,
      demanda_revision: bruta.demanda_revision,
    };

    const enrollment = await seed<{ id: string }>("followup_enrollments", {
      organization_id: orgId,
      pointer_id: pointer.id,
      version_id: version.id,
      contact_id: contact.id,
      conversation_id: boundary.conversation_id,
      service_boundary: boundary,
      current_node_id: "w1",
      status: "active",
      next_eval_at: new Date(Date.now() - 60_000).toISOString(),
    });
    enrollmentId = enrollment.id;
  });

  test.afterAll(async () => {
    if (enrollmentId) await admin.from("followup_enrollments").delete().eq("id", enrollmentId);
    await admin.from("followup_flow_pointers").delete().eq("name", `Relógio E2E ${brand}`);
    await admin.from("contacts").delete().eq("display_name", `Relógio E2E ${brand}`);
  });

  test("Wrong secret is refused — and the clock DOES NOT tick", async () => {
    const before = await readEnrollment();
    expect(before.current_node_id, "pré-condição: o enrollment começa parado no nó de espera").toBe(
      "w1",
    );

    const code = beatInClock("segredo-errado-de-proposito");
    expect(code, "batida sem o segredo certo tem de ser recusada").toBe(403);

    const after = await readEnrollment();
    expect(
      after,
      "a batida foi recusada mas o follow-up andou — a recusa não está protegendo nada",
    ).toEqual(before);
  });

  test("⭐ with the right secret, the beats move the enrollment to the end", async () => {
    const initial = await readEnrollment();
    expect(initial.current_node_id, "ainda parado depois da batida recusada").toBe("w1");

    expect(beatInClock(secretInternal()), "a batida autorizada tem de ser aceita").toBe(200);

    const agendado = await readEnrollment();
    expect(agendado.steps_taken, "a primeira batida não executou o nó de espera").toBeGreaterThan(
      initial.steps_taken,
    );
    expect(agendado.current_node_id, "o wait ainda não venceu — não pode ter avançado").toBe("w1");
    expect(
      new Date(agendado.next_eval_at ?? 0).getTime(),
      "a espera não foi agendada para o futuro",
    ).toBeGreaterThan(Date.now());

    const { error } = await admin
      .from("followup_enrollments")
      .update({ next_eval_at: new Date(Date.now() - 1_000).toISOString() })
      .eq("id", enrollmentId);
    if (error) throw new Error(`adiantar o relógio do fixture falhou: ${error.message}`);

    expect(beatInClock(secretInternal()), "a segunda batida tem de ser aceita").toBe(200);

    const end = await readEnrollment();
    expect(end.current_node_id, "o fluxo não chegou ao nó final").toBe("e1");
    expect(end.steps_taken, "o segundo passo não foi contado").toBeGreaterThan(
      agendado.steps_taken,
    );
  });
});
