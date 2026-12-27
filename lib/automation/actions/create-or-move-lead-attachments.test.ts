import { describe, expect, it, vi } from "vitest";


const storage = vi.hoisted(() => ({
  copias: [] as Array<[string, string]>,
  falhar: false,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: null, error: null }),
    storage: {
      from: () => ({
        copy: async (from: string, to: string) => {
          storage.copias.push([from, to]);
          return storage.falhar
            ? { data: null, error: { message: "storage: objeto não encontrado" } }
            : { data: { path: to }, error: null };
        },
      }),
    },
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/create-or-move-lead";
import type { ActionCtx } from "@/lib/automation/types";
import { ORG_ID, PIPE, stage, pipelineRow, makeDb, type StageRow } from "@/tests/helpers/stages-db-double";

const AFTER_SALES_PIPELINE = "66666666-4444-4444-8866-666666666666";

const WON_STAGE = stage({
  id: "pago",
  slug: "pago",
  name: "Pago",
  pipeline_id: PIPE,
  position: 3000,
  is_won: true,
});
const AFTER_SALES_STAGE = stage({
  id: "pos_venda",
  slug: "pos_venda",
  name: "Pós-venda",
  pipeline_id: AFTER_SALES_PIPELINE,
  position: 7000,
});

const WON_DEAL = {
  id: "lead-ganho-1",
  pipeline_id: PIPE,
  stage_id: "pago",
  organization_id: ORG_ID,
  contact_id: "contato-1",
  status: "won",
  title: "Pacote Cancún — 7 noites",
  description: "Seguro e voucher emitidos",
  value_cents: 1250000,
  recurring_value_cents: null,
  recurring_period: null,
  recurring_months: null,
  currency: "BRL",
  owner_user_id: null,
  owner_agent_id: null,
  expected_close_date: null,
  tags: ["venda-fechada"],
  source: "whatsapp",
  custom_fields: { destino: "Cancún" },
  source_metadata: {},
};

const POLICY = {
  id: "anexo-apolice",
  organization_id: ORG_ID,
  lead_id: WON_DEAL.id,
  field_key: "voucher",
  file_name: "apolice.pdf",
  file_size: 184320,
  mime_type: "application/pdf",
  storage_path: `${ORG_ID}/leads/${WON_DEAL.id}/voucher/anexo-apolice.pdf`,
  created_by: null,
};

type Row = Record<string, unknown>;

function dbOfWon(attachments: Row[] = [POLICY], extrasOfStage: StageRow[] = []) {
  const db = makeDb({
    contacts: [{ id: "contato-1", organization_id: ORG_ID }],
    pipelines: [
      pipelineRow({ id: PIPE, name: "Sales" }),
      pipelineRow({ id: AFTER_SALES_PIPELINE, name: "Experiência do Cliente" }),
    ],
    stages: [WON_STAGE, AFTER_SALES_STAGE, ...extrasOfStage],
    leads: [{ ...WON_DEAL }] as never,
  });
  (db.tabelas as unknown as Record<string, Row[]>).crm_lead_attachments = attachments.map((a) => ({
    ...a,
  }));
  return db;
}

function ctxOfWon(db: ReturnType<typeof makeDb>): ActionCtx {
  return {
    admin: db.client as unknown as ActionCtx["admin"],
    organizationId: ORG_ID,
    ruleId: "rule-pos-venda",
    ruleName: "Ganho → pós-venda",
    event: {
      id: "ev-ganho-1",
      organization_id: ORG_ID,
      event_type: "lead.won",
      entity_kind: "crm_lead",
      entity_id: WON_DEAL.id,
      payload: { lead_id: WON_DEAL.id },
      metadata: {},
    } as unknown as ActionCtx["event"],
    context: {
      lead: { ...WON_DEAL },
      contact: { id: "contato-1", name: "Fulano", phone_number: "+5511999990001" },
    },
    requestId: "req-1",
  };
}

const CONFIG_POST_SALE = { pipeline_id: AFTER_SALES_PIPELINE, stage_id: "pos_venda" };

function attachmentsOfDb(db: ReturnType<typeof makeDb>): Row[] {
  return ((db.tabelas as unknown as Record<string, Row[]>).crm_lead_attachments ??= []) as Row[];
}

describe("create_or_move_lead — lead.won carries Sales card attachments (#4544)", () => {
  it("the after-sales card is created WITH the attachment: new row, new Storage path, same file", async () => {
    storage.copias = [];
    storage.falhar = false;
    const db = dbOfWon();

    const result = await getAction("create_or_move_lead")!.execute(ctxOfWon(db), CONFIG_POST_SALE);

    expect(result).toMatchObject({ type: "create_or_move_lead", status: "success" });
    const created = db.tabelas.crm_leads.find((l) => l.id !== WON_DEAL.id);
    expect(created, "o card novo no funil de pós-venda").toBeDefined();
    expect((result.detail as Record<string, unknown>).anexos).toBe(1);

    const rows = attachmentsOfDb(db);
    expect(rows, "a linha da origem + a linha do destino").toHaveLength(2);

    const ofDestination = rows.find((row) => row.lead_id === created?.id);
    expect(ofDestination, "o anexo aponta para o card NOVO").toBeDefined();
    expect(ofDestination).toMatchObject({
      organization_id: ORG_ID,
      field_key: "voucher",
      file_name: "apolice.pdf",
      file_size: 184320,
      mime_type: "application/pdf",
    });


    expect(String(ofDestination?.storage_path)).toMatch(
      new RegExp(`^${ORG_ID}/leads/${created?.id}/voucher/[0-9a-f-]+\\.pdf$`),
    );
    expect(ofDestination?.storage_path).not.toBe(POLICY.storage_path);


    expect(storage.copias).toEqual([[POLICY.storage_path, String(ofDestination?.storage_path)]]);


    const ofOrigin = rows.find((row) => row.lead_id === WON_DEAL.id);
    expect(ofOrigin).toMatchObject({ id: POLICY.id, storage_path: POLICY.storage_path });
  });

  it("CONTROL: a source card without attachments still creates the destination without copying", async () => {
    storage.copias = [];
    storage.falhar = false;
    const db = dbOfWon([]);

    const result = await getAction("create_or_move_lead")!.execute(ctxOfWon(db), CONFIG_POST_SALE);

    expect(result).toMatchObject({ status: "success", detail: { anexos: 0 } });
    expect(storage.copias).toEqual([]);
    expect(attachmentsOfDb(db)).toEqual([]);
    expect(db.tabelas.crm_leads.filter((l) => l.pipeline_id === AFTER_SALES_PIPELINE)).toHaveLength(1);
  });

  it("copy failure does NOT prevent the pipeline transfer, and the receipt records the failure", async () => {
    storage.copias = [];
    storage.falhar = true;
    const db = dbOfWon();

    const result = await getAction("create_or_move_lead")!.execute(ctxOfWon(db), CONFIG_POST_SALE);

    expect(result).toMatchObject({
      status: "success",
      detail: { anexos: 0, anexos_com_falha: 1 },
    });

    expect(attachmentsOfDb(db)).toHaveLength(1);
    expect(attachmentsOfDb(db)[0]).toMatchObject({ lead_id: WON_DEAL.id });
    storage.falhar = false;
  });
});
