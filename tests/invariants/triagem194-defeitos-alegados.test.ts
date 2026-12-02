import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";

import type { HandlerCtx } from "@/lib/api/handlers/types";

import { pgComoSupabase } from "../pg-como-supabase";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});
const db = pgComoSupabase(pool);

const ORG = "d194b000-0000-4000-8000-000000000001";
const USER = "d194b000-0000-4000-8000-0000000000a1";
const VIEWER = "d194b000-0000-4000-8000-0000000000a2";
const requestDbPool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 1,
});
let requestUser = USER;

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const actor = requestUser;


    await requestDbPool.query("set role authenticated");
    await requestDbPool.query("select set_config('request.jwt.claims',$1,false)", [
      JSON.stringify({ sub: actor, role: "authenticated", aal: "aal2" }),
    ]);
    const base = pgComoSupabase(requestDbPool) as unknown as Record<string, unknown>;
    return {
      ...base,
      from: base.from,
      rpc: base.rpc,
      auth: {
        getUser: async () => ({ data: { user: { id: actor } }, error: null }),
      },
    };
  },
}));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true }),
}));

function ctx(): HandlerCtx {
  return {
    organization_id: ORG,
    actor: { type: "user", id: USER },
    requestId: "req-triagem-194",
  };
}

async function createContact(fields: Record<string, unknown> = {}): Promise<string> {
  const base: Record<string, unknown> = {
    organization_id: ORG,
    display_name: "Alvo da triagem",
    source: "manual",
    ...fields,
  };
  const keys = Object.keys(base);
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (${keys.map((k) => `"${k}"`).join(",")})
     values (${keys.map((_, i) => `$${i + 1}`).join(",")}) returning id`,
    keys.map((k) =>
      typeof base[k] === "object" && base[k] !== null ? JSON.stringify(base[k]) : base[k],
    ),
  );
  return rows[0]!.id;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-triagem-194', 'Triagem LTDA', 'Triagem') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into auth.users (id, email) values
       ($1, 'admin-triagem-194@invariant.test'),
       ($2, 'viewer-triagem-194@invariant.test')
     on conflict (id) do nothing`,
    [USER, VIEWER],
  );
  await pool.query(
    `insert into user_organizations (organization_id, user_id, role, accepted_at)
     values ($1, $2, 'admin', now()), ($1, $3, 'viewer', now())`,
    [ORG, USER, VIEWER],
  );
});

afterAll(async () => {
  await requestDbPool.end();
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.query("delete from auth.users where id = any($1::uuid[])", [[USER, VIEWER]]);
  await pool.end();
});



describe("o instrumento", () => {
  it("the generated columns that this file assumes EXIST in the measured database", async () => {
    const { rows } = await pool.query<{ chave: string }>(
      `select table_name || '.' || column_name as chave
         from information_schema.columns
        where table_schema='public' and is_generated='ALWAYS'`,
    );
    const keys = rows.map((r) => r.chave);
    expect(keys).toContain("contacts.email_normalized");
    expect(keys).toContain("channel_sessions.is_warmup_complete");
  });
});



describe("defect 2 — save contact email", () => {
  it("the PATCH completes and the email is saved", async () => {
    const { patchContactHandler } = await import("@/app/api/v1/contacts/_handler");
    const id = await createContact();

    let error: unknown = null;
    await patchContactHandler(db, ctx(), id, { email: "cliente@exemplo.com" } as never).catch(
      (e) => {
        error = e;
      },
    );

    const { rows } = await pool.query<{ email: string | null; email_normalized: string | null }>(
      "select email, email_normalized from contacts where id = $1",
      [id],
    );
    expect(
      error === null,
      `o handler lançou: ${(error as { detail?: string; message?: string })?.detail ?? (error as Error)?.message}`,
    ).toBe(true);
    expect(rows[0]!.email, "o e-mail não foi gravado").toBe("cliente@exemplo.com");

    expect(rows[0]!.email_normalized).toBe("cliente@exemplo.com");
  });

  it("PATCH does not include OTHER fields from the same instruction", async () => {


    const { patchContactHandler } = await import("@/app/api/v1/contacts/_handler");
    const id = await createContact();

    await patchContactHandler(db, ctx(), id, {
      email: "outro@exemplo.com",
      name: "Nome que precisa sobreviver",
    } as never).catch(() => null);

    const { rows } = await pool.query<{ name: string | null }>(
      "select name from contacts where id = $1",
      [id],
    );
    expect(rows[0]!.name, "o campo vizinho morreu junto com o e-mail").toBe(
      "Nome que precisa sobreviver",
    );
  });
});



describe("defect 3 — LGPD anonymization", () => {
  it("the anonymized contact LEAVES the database", async () => {
    const { POST } = await import("@/app/api/v1/lgpd/anonymize/route");
    const id = await createContact({ name: "Titular Real", email: "titular@exemplo.com" });

    const req = {
      json: async () => ({ contact_id: id, justification: "pedido do titular via triagem" }),
      headers: new Headers(),
    } as unknown as Request;

    const res = await POST(req as never);
    const body = (await res.json()) as Record<string, unknown>;

    const { rows } = await pool.query<{
      is_anonymized: boolean;
      name: string | null;
      email: string | null;
    }>("select is_anonymized, name, email from contacts where id = $1", [id]);

    expect(
      rows[0]!.is_anonymized,
      `a anonimização NÃO aconteceu — resposta ${res.status} ${JSON.stringify(body)}`,
    ).toBe(true);
    expect(rows[0]!.name, "o nome do titular continua no banco").not.toBe("Titular Real");
    expect(rows[0]!.name, "rótulo único dos dois caminhos (#1504)").toMatch(/^Cliente Anonimizado #[0-9a-f]{8}$/);
    expect(rows[0]!.email, "o e-mail do titular continua no banco").toBeNull();
  });

  it("admin roleless member receives 403 and contact remains intact", async () => {
    const { POST } = await import("@/app/api/v1/lgpd/anonymize/route");
    const id = await createContact({ name: "Titular Protegido", email: "protegido@exemplo.com" });
    requestUser = VIEWER;
    try {
      const req = {
        json: async () => ({ contact_id: id, justification: "tentativa sem permissão" }),
        headers: new Headers(),
      } as unknown as Request;
      const res = await POST(req as never);
      expect(res.status).toBe(403);
      const { rows } = await pool.query<{ is_anonymized: boolean; email: string | null }>(
        "select is_anonymized, email from contacts where id = $1",
        [id],
      );
      expect(rows[0]).toEqual({ is_anonymized: false, email: "protegido@exemplo.com" });
    } finally {
      requestUser = USER;
    }
  });
});



describe("defect 4 — end of warm-up", () => {
  it("channel status is still updated when warm-up ends", async () => {
    const { dispatchWahaEvent } = await import("@/lib/waha/ingest");

    const { rows: s } = await pool.query<{ id: string }>(
      `insert into channel_sessions
         (organization_id, waha_session_name, webhook_secret_encrypted, status, warmup_started_at)
       values ($1, 'triagem-194', '\\x00'::bytea, 'STARTING', now() - interval '8 days')
       returning id`,
      [ORG],
    );
    const sessionId = s[0]!.id;


    await pool.query(
      `insert into channel_knobs (organization_id, channel_session_id, number_activated_at)
       values ($1, $2, now() - interval '40 days')`,
      [ORG, sessionId],
    );

    await dispatchWahaEvent(
      db,
      {
        id: sessionId,
        organization_id: ORG,
        is_warmup_complete: false,
        warmup_started_at: new Date(Date.now() - 8 * 864e5).toISOString(),
      } as never,
      { event: "session.status", payload: { status: "WORKING" } } as never,
      "req-triagem-194",
    );

    const { rows } = await pool.query<{ status: string; is_warmup_complete: boolean | null }>(
      "select status, is_warmup_complete from channel_sessions where id = $1",
      [sessionId],
    );
    expect(rows[0]!.status, "o espelho do canal congelou no estado antigo").toBe("WORKING");
    expect(rows[0]!.is_warmup_complete, "o aquecimento não foi marcado como concluído").toBe(true);
  });
});


vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
