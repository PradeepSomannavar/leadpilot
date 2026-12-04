import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  MAX_LOTES,
  TAMANHO_DO_LOTE,
  houveEfeito,
  podarHistorico,
  type PodaDb,
} from "@/app/api/v1/cron/data-retention/route";
import { RETENCAO_MIDIA_DIAS_PISO } from "@/lib/retencao/politica";

const ROOT = process.cwd();
const MIGRATION = join(
  ROOT,
  "supabase",
  "migrations",
  "20261005200301_0557_retencao_de_midia_opt_in_e_marcador.sql",
);
const BASELINE = join(ROOT, "supabase", "baseline.sql");

const migration = readFileSync(MIGRATION, "utf8");
const baseline = readFileSync(BASELINE, "utf8");

const adapter = {
  fetchInboundMedia: vi.fn(async () => ({ buffer: new ArrayBuffer(8), mime: "image/jpeg" })),
};
let message: Record<string, unknown> | null = null;
const chainMessage = {
  select: () => chainMessage,
  eq: () => chainMessage,
  maybeSingle: async () => ({ data: message, error: null }),
};


const appendix = (() => {
  const start = baseline.indexOf(
    "-- ---- a limpeza de mídia ganha interruptor, marca a mensagem e obedece à LGPD (migration 0557) ----",
  );
  expect(start).toBeGreaterThan(0);
  const body = baseline.indexOf("create or replace function public.fn_enfileirar_midia_vencida", start);
  expect(body).toBeGreaterThan(0);
  const after = baseline.indexOf("\ncreate or replace function public.fn_", body + 10);
  return baseline.slice(start, after > 0 ? after : body + 8000);
})();


function bodyOfOverdue(sql: string): string {
  const start = sql.indexOf("1. VENCIDAS");
  const end = sql.indexOf("2. ÓRFÃOS", start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end);
}

describe("media retention exists in the schema, in BOTH ways that the self-host applies", () => {
  it("cleaning remains ON for those that already exist: default TRUE and no UPDATE on the switch", () => {
    for (const [label, sql] of [
      ["migration", migration],
      ["baseline", appendix],
    ] as const) {
      expect(sql, label).toContain(
        "add column if not exists media_retention_enforced boolean not null default true",
      );
      expect(sql, label).not.toMatch(/set\s+media_retention_enforced\s*=/);
    }
  });

  it("the function only expires ON organization (without enforced, nothing expires)", () => {
    for (const [label, sql] of [
      ["migration", migration],
      ["baseline", appendix],
    ] as const) {
      const overdue = bodyOfOverdue(sql);
      expect(overdue, label).toContain("and o.media_retention_enforced");

      expect(overdue.indexOf("and o.media_retention_enforced"), label).toBeLessThan(
        overdue.indexOf("order by m.created_at"),
      );
    }
  });

  it("the 30-day floor is valid EVEN with a lower value recorded in the bank", () => {
    const floor = "greatest(coalesce(o.media_retention_days, 365), 30)";
    expect(bodyOfOverdue(migration)).toContain(floor);
    expect(bodyOfOverdue(baseline)).toContain(floor);


    expect(migration).toContain(`'media_retention_days', alvo.retencao_dias`);
  });

  it("expired media loses BOTH pointers, disappears with the transcription and is marked", () => {
    for (const [label, sql] of [
      ["migration", migration],
      ["baseline", appendix],
    ] as const) {
      expect(sql, label).toContain("media_storage_path = null");
      expect(sql, label).toContain("media_url = null");
      expect(sql, label).toContain("media_derived_text = null");
      expect(sql, label).toContain(`'media_status', 'expired'`);
      expect(sql, label).toContain(`'media_expired_at'`);
    }
  });

  it("LGPD request in progress SUSPENDS organization expiration", () => {
    for (const [label, sql] of [
      ["migration", migration],
      ["baseline", appendix],
    ] as const) {
      const overdue = bodyOfOverdue(sql);
      expect(overdue, label).toContain("from public.lgpd_requests r");
      expect(overdue, label).toContain("and r.status in ('received', 'processing')");
      expect(overdue, label).toContain("r.organization_id = m.organization_id");
    }
  });

  it("pruning is in BATCH and ONLY in message: templates and avatars are left out", () => {
    for (const [label, sql] of [
      ["migration", migration],
      ["baseline", appendix],
    ] as const) {
      const overdue = bodyOfOverdue(sql);
      expect(overdue, label).toContain("limit v_lim");
      expect(overdue, label).toContain("from public.messages m");
      expect(overdue, label).not.toContain("avatar_storage_path");
      expect(overdue, label).not.toContain("template");
      expect(overdue, label).not.toContain("conversation_notes");
    }
  });
});

describe("cron data-retention batch drain (#1534)", () => {

  function dbOfMedia(
    sequence: Array<{ vencidas: number; orfas?: number; expurgadas?: number }>,
  ): { db: PodaDb; lotes: number[] } {
    const batches: number[] = [];
    const remaining = [...sequence];
    const db: PodaDb = {
      async rpc() {
        return { data: 0, error: null };
      },
      async apagarRascunhos() {
        return { data: 0, error: null };
      },
      async enfileirarMidia(batch) {
        batches.push(batch);
        return { data: remaining.shift() ?? { vencidas: 0, orfas: 0 }, error: null };
      },
    };
    return { db, lotes: batches };
  }

  it("drains in batches of 1000 with a cap of 20 per run — never all in one shot", async () => {
    const full = Array.from({ length: MAX_LOTES + 3 }, () => ({ vencidas: TAMANHO_DO_LOTE, orfas: 0 }));
    const { db, lotes: batches } = dbOfMedia(full);
    const r = await podarHistorico(db, {});

    expect(batches).toHaveLength(MAX_LOTES);
    expect(batches.every((l) => l === TAMANHO_DO_LOTE)).toBe(true);
    expect(r.lotes_midia).toBe(MAX_LOTES);
    expect(r.midia_enfileirada).toBe(MAX_LOTES * TAMANHO_DO_LOTE);

    expect(r.midia_tem_resto).toBe(true);
    expect(r.retencao_midia_dias).toBe(RETENCAO_MIDIA_DIAS_PISO);
  });

  it("for the first incomplete batch and sum overdue + orphaned", async () => {
    const { db, lotes: batches } = dbOfMedia([
      { vencidas: TAMANHO_DO_LOTE, orfas: TAMANHO_DO_LOTE },
      { vencidas: 321, orfas: 12 },
    ]);
    const r = await podarHistorico(db, {});

    expect(batches).toHaveLength(2);
    expect(r.lotes_midia).toBe(2);
    expect(r.midia_enfileirada).toBe(TAMANHO_DO_LOTE * 2 + 321 + 12);
    expect(r.midia_tem_resto).toBe(false);
    expect(r.midia_expurgada).toBe(0);
  });

  it("a round that only queued AUDITA media (retention.sweep_run)", async () => {
    const base = await podarHistorico(dbOfMedia([{ vencidas: 0, orfas: 0 }]).db, {});
    expect(houveEfeito(base)).toBe(false);
    expect(houveEfeito({ ...base, midia_enfileirada: 1 })).toBe(true);

    expect(houveEfeito({ ...base, midia_expurgada: 1 })).toBe(true);
  });
});

describe("the route messages/[id]/media does not re-fetch what has expired from the provider", () => {
  vi.mock("@/lib/supabase/server", () => ({
    createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: "usuario-1" } }, error: null }) },
      from: () => chainMessage,
    }),
  }));
  vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => ({ idioma: "pt-BR" }) }));
  vi.mock("@/lib/auth/require-role", () => ({
    apiActiveOrganization: async () => ({ ok: true, org: { orgId: "org-1" } }),
  }));
  vi.mock("@/lib/channels", () => ({
    CHANNEL_SESSION_REF_COLUMNS: "id",
    DEFAULT_CHANNEL_PROVIDER: "waha",
    getAdapter: () => adapter,
    resolveSessionRef: () => ({ session: "s" }),
  }));
  vi.mock("@/lib/supabase/admin", () => ({
    createAdminClient: () => ({
      from: () => {
        const q: Record<string, unknown> = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({ data: { provider: "waha", id: "s" }, error: null }),
        };
        return q;
      },
      storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: { message: "x" } }) }) },
    }),
  }));

  async function call(): Promise<Response> {
    const { GET } = await import("@/app/api/v1/messages/[id]/media/route");

    return GET(new Request("http://localhost/api/v1/messages/mensagem-1/media") as never, {
      params: Promise.resolve({ id: "mensagem-1" }),
    });
  }

  beforeEach(() => {
    adapter.fetchInboundMedia.mockClear();
    message = null;
  });

  it("expired → 410 and NO call to provider", async () => {
    message = {
      id: "mensagem-1",
      media_url: null,
      media_storage_path: null,
      media_mime: "image/jpeg",
      channel_session_id: "s",
      metadata: { media_status: "expired", media_retention_days: 365 },
    };

    const answer = await call();
    expect(answer.status).toBe(410);
    expect(adapter.fetchInboundMedia).not.toHaveBeenCalled();
    const body = (await answer.json()) as { error?: { code?: string; message?: string } };
    expect(body.error?.code).toBe("media_expired");
    expect(body.error?.message).toContain("days");
  });

  it("without media and WITHOUT marker continues 404 (the 410 is just what existed)", async () => {
    message = {
      id: "mensagem-1",
      media_url: null,
      media_storage_path: null,
      media_mime: null,
      channel_session_id: "s",
      metadata: null,
    };

    const answer = await call();
    expect(answer.status).toBe(404);
    expect(adapter.fetchInboundMedia).not.toHaveBeenCalled();

    const body = (await answer.json()) as { error?: { message?: string } };
    expect(body.error?.message).toBe("Message has no media.");
  });

  it("media not yet persisted continues to fetch it from the provider (control)", async () => {
    message = {
      id: "mensagem-1",
      media_url: "https://provider.test/a.jpg",
      media_storage_path: null,
      media_mime: "image/jpeg",
      channel_session_id: "s",
      metadata: { media_status: "stored" },
    };

    const answer = await call();
    expect(answer.status).toBe(200);
    expect(adapter.fetchInboundMedia).toHaveBeenCalledTimes(1);
  });
});
