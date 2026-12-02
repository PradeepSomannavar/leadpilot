import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { CANAIS_QUE_RESPONDEM_ANTES } from "@/lib/channels/capabilities";

import {
  type BancoDoPortao,
  esquecerRetrato,
  invalidarRetrato,
  RECURSOS_DO_CRON,
  recursoOcioso,
  recursoTemTrabalho,
  TTL_DO_RETRATO_MS,
} from "./piso-ocioso";

type QueryDubbed = (sql: string) => Promise<{ rows: unknown[]; rowCount: number }>;

function database(row: Record<string, unknown> = {}) {
  const queries: string[] = [];
  const query = vi.fn<QueryDubbed>(async (sql: string) => {
    queries.push(sql);
    return { rows: [row], rowCount: 1 };
  });
  const gate = { query } as unknown as BancoDoPortao;
  return { consultas: queries, query, portao: gate };
}

const ALL_EMPTY = {
  prospeccao: false,
  campanhas: false,
  historico: false,
  agenda_google: false,
  agenda_google_push: false,
};

beforeEach(() => {
  esquecerRetrato();
  vi.restoreAllMocks();
});

describe("Idle-threshold gate", () => {
  it("History signal checks outage recovery (Spec 32), not only a running import", async () => {
    const db = database(ALL_EMPTY);
    await recursoTemTrabalho("historico", 1_000, db.portao);
    const sql = (db.consultas[0] ?? "").replace(/\s+/g, " ");
    expect(sql).toContain("importacoes_de_historico where status in ('rodando', 'aguardando')");
    expect(sql).toContain("event_type = 'channel_session.status_changed'");
    expect(sql).toContain("payload ->> 'from_status' = 'WORKING'");
    expect(sql).toContain("kind in ('recuperacao_da_queda', 'cliente_sem_resposta_na_queda')");
  });

  it("Replay signal also checks accepted input acknowledged before processing, only for its channels", async () => {
    const parameters: unknown[] = [];
    const query = vi.fn(async (sql: string, p?: unknown[]) => {
      parameters.push(sql, p);
      return { rows: [ALL_EMPTY], rowCount: 1 };
    });
    await recursoTemTrabalho("webhook_replay", 1_000, { query } as unknown as BancoDoPortao);
    const sql = String(parameters[0] ?? "").replace(/\s+/g, " ");
    expect(sql).toContain("status = 'error' and error_message like 'transitoria:%'");
    expect(sql).toContain("status = 'received' and valid_signature and provider = any($1::text[])");
    expect(sql).not.toContain("interval '6 hours'");
    expect(parameters[1]).toEqual([[...CANAIS_QUE_RESPONDEM_ANTES]]);
    expect(CANAIS_QUE_RESPONDEM_ANTES.length).toBeGreaterThan(0);
  });

  it("One query covers all resources", async () => {
    const db = database(ALL_EMPTY);
    const responses = await Promise.all(
      RECURSOS_DO_CRON.map((feature) => recursoTemTrabalho(feature, 1_000, db.portao)),
    );
    expect(responses).toEqual(RECURSOS_DO_CRON.map(() => false));
    expect(db.query).toHaveBeenCalledOnce();
  });

  it("Each column maps to its resource — positive control that not everything is false", async () => {
    const db = database({
      prospeccao: true,
      campanhas: false,
      historico: true,
      agenda_google: false,
      agenda_google_push: true,
    });
    expect(await recursoTemTrabalho("prospeccao", 1_000, db.portao)).toBe(true);
    expect(await recursoTemTrabalho("historico", 1_000, db.portao)).toBe(true);
    expect(await recursoOcioso("campanhas", 1_000, db.portao)).toBe(true);
    expect(await recursoOcioso("agenda_google", 1_000, db.portao)).toBe(true);
    expect(await recursoTemTrabalho("agenda_google_push", 1_000, db.portao)).toBe(true);
    expect(db.query).toHaveBeenCalledOnce();
  });

  it("⭐ 100 ticks within the window = 1 query, not one per minute", async () => {
    const db = database(ALL_EMPTY);
    for (let tick = 0; tick < 100; tick++) {
      expect(await recursoOcioso("prospeccao", 1_000, db.portao)).toBe(true);
    }
    expect(db.query).toHaveBeenCalledOnce();

    await recursoTemTrabalho("prospeccao", 1_000 + TTL_DO_RETRATO_MS + 1, db.portao);
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it("A failed read means work exists and caches the failure", async () => {
    const query = vi.fn<QueryDubbed>(async () => {
      throw new Error("relation does not exist");
    });
    const gateLocal = { query } as unknown as BancoDoPortao;
    for (let tick = 0; tick < 100; tick++) {
      expect(await recursoTemTrabalho("prospeccao", 1_000, gateLocal)).toBe(true);
    }
    expect(query).toHaveBeenCalledOnce();
  });

  it("Unavailable pool without SUPABASE_DB_URL does not crash the route; it runs", async () => {
    expect(await recursoTemTrabalho("historico")).toBe(true);
  });

  it("A stale snapshot is invalid: newly enabled features run on the first tick after the window", async () => {
    const empty = database(ALL_EMPTY);
    expect(await recursoTemTrabalho("campanhas", 1_000, empty.portao)).toBe(false);

    const withCampaign = database({ ...ALL_EMPTY, campanhas: true });
    expect(
      await recursoTemTrabalho("campanhas", 1_000 + TTL_DO_RETRATO_MS + 1, withCampaign.portao),
    ).toBe(true);
  });

  it("⭐ A campaign enabled immediately after an empty snapshot runs on the next minute tick", async () => {
    const emptyLocal = database(ALL_EMPTY);
    expect(await recursoOcioso("campanhas", 0, emptyLocal.portao)).toBe(true);

    const withCampaignLocal = database({ ...ALL_EMPTY, campanhas: true });
    expect(await recursoOcioso("campanhas", 60_000, withCampaignLocal.portao)).toBe(false);
    expect(withCampaignLocal.query).toHaveBeenCalledOnce();
  });

  it("Every resource has a query column because an omitted column would keep it disabled", async () => {
    const db = database(ALL_EMPTY);
    await recursoTemTrabalho("followup", 1_000, db.portao);
    for (const featureLocal of RECURSOS_DO_CRON) {
      expect(db.consultas[0], `coluna '${featureLocal}' ausente do retrato`).toMatch(new RegExp(`\\) as ${featureLocal}\\b`));
    }
  });

  it("⭐ Invalidating triggers a reread on the next tick within the same window (#3694)", async () => {
    const emptyLocal2 = database(ALL_EMPTY);
    expect(await recursoTemTrabalho("followup", 1_000, emptyLocal2.portao)).toBe(false);

    invalidarRetrato();
    const withEnrollment = database({ ...ALL_EMPTY, followup: true });
    expect(await recursoTemTrabalho("followup", 1_001, withEnrollment.portao)).toBe(true);
    expect(withEnrollment.query).toHaveBeenCalledOnce();
  });

  it("A read in flight during invalidation does not save the stale snapshot", async () => {
    let drop: (v: { rows: unknown[]; rowCount: number }) => void = () => {};
    const slow = { query: () => new Promise((r) => (drop = r)) } as unknown as BancoDoPortao;
    const inFlight = recursoTemTrabalho("followup", 1_000, slow);

    invalidarRetrato();
    drop({ rows: [ALL_EMPTY], rowCount: 1 });
    expect(await inFlight).toBe(false);

    const withEnrollmentLocal = database({ ...ALL_EMPTY, followup: true });
    expect(await recursoTemTrabalho("followup", 1_001, withEnrollmentLocal.portao)).toBe(true);
  });

  it("Follow-up signal stays aligned with the claim it saves; a narrower signal would silence the engine", async () => {
    const db = database(ALL_EMPTY);
    await recursoTemTrabalho("followup", 1_000, db.portao);
    const sql = db.consultas[0] ?? "";
    const signal = sql.slice(sql.indexOf("from followup_enrollments"), sql.indexOf(") as followup,"));

    const baseline = readFileSync(join(__dirname, "..", "..", "supabase", "baseline.sql"), "utf8");
    const start = baseline.lastIndexOf("create or replace function fn_claim_due_followup_enrollments");
    expect(start).toBeGreaterThan(0);
    const claim = baseline.slice(start, baseline.indexOf("$$;", start));

    expect(/organizations/.test(signal), "sinal e claim discordam sobre a organização operante").toBe(
      /organizations/.test(claim),
    );
    const withoutSpace = (text: string) => text.replace(/\s+/g, "");
    for (const condition of ["'active','waiting_reply','dormente'", "next_eval_at<=now()", "claimed_until"]) {
      expect(withoutSpace(claim)).toContain(condition);
      expect(withoutSpace(signal)).toContain(condition);
    }
  });
});
