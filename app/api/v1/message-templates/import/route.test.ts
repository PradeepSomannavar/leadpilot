import { existsSync, readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestWithSize } from "@/tests/helpers/request-with-size";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  guard: vi.fn(),
  apoio: vi.fn(),
  audit: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  marca: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.guard }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: h.apoio }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/branding/exit", () => ({ outputBranding: h.marca }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: h.from, rpc: h.rpc }),
}));

import { POST } from "@/app/api/v1/message-templates/importar/route";
import { BLUEPRINT_FORMAT, BLUEPRINT_ITEM_CAP } from "@/lib/templates/blueprint";

const ORG = "c7d40000-0000-4000-8000-000000000011";
const USER = "c7d40000-0000-4000-8000-000000000012";

const MIGRATION =
  "supabase/legacy-migrations/20261102120000_9091_importar_blueprint_uma_vez_por_organizacao.sql";

type Row = Record<string, unknown>;
type Filter = { coluna: string; valor: unknown };
type RpcArguments = { p_org: string; p_itens: Row[] };

function fakeDb(initial: Row[] = []) {
  const rows: Row[] = initial.map((row) => ({ ...row }));
  const inserts: Row[][] = [];
  const calls: RpcArguments[] = [];
  // One queue per organization; the test uses one, as the real case does.
  const queues = new Map<string, Promise<unknown>>();

  function countQuery(options?: { count?: string; head?: boolean }) {
    const filters: Filter[] = [];
    const q = {
      eq(column: string, value: unknown) {
        filters.push({ coluna: column, valor: value });
        return q;
      },
      is(column: string, value: unknown) {
        filters.push({ coluna: column, valor: value });
        return q;
      },
      then<T>(resolve: (value: unknown) => T) {
        const matched = rows.filter((row) =>
          filters.every((f) => row[f.coluna] === f.valor),
        );
        return Promise.resolve(
          options?.head ? { count: matched.length, error: null } : { data: matched, error: null },
        ).then(resolve);
      },
    };
    return q;
  }

  h.from.mockImplementation((table: string) => {
    if (table !== "message_templates") throw new Error(`tabela inesperada: ${table}`);
    return {
      select: (columns: string, options?: { count?: string; head?: boolean }) =>
        countQuery(options),
      insert: (newRows: Row[]) => {
        // THE WRITE ARRIVES AFTER a round trip to the database: that's the window that lets
        // two simultaneous POSTs both pass the check.
        return new Promise((resolve) =>
          setTimeout(() => {
            inserts.push(newRows);
            rows.push(...newRows);
            resolve({ error: null });
          }, 5),
        );
      },
    };
  });

  h.rpc.mockImplementation(async (name: string, rpcArgs: RpcArguments) => {
    if (name !== "fn_import_quick_reply_blueprint") {
      throw new Error(`rpc inesperada: ${name}`);
    }
    calls.push(rpcArgs);

    const previous = queues.get(rpcArgs.p_org) ?? Promise.resolve();
    let release!: () => void;
    queues.set(
      rpcArgs.p_org,
      previous.then(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      ),
    );
    // THE LOCK: whoever arrives later waits for the first transaction to finish. Without
    // this wait, two simultaneous POSTs would both count zero and write twice.
    await previous;
    try {
      // Yields the turn already INSIDE the transaction: two concurrent calls that
      // escaped the lock would both arrive here before the insert.
      await new Promise((resolve) => setTimeout(resolve, 5));
      const taken = rows.some(
        (row) => row.organization_id === rpcArgs.p_org && row.owner_user_id === null,
      );
      if (taken) return { data: { aplicado: false, importadas: 0 }, error: null };

      const newRows = rpcArgs.p_itens.map((entry, index) => ({
        organization_id: rpcArgs.p_org,
        owner_user_id: null,
        title: entry.titulo,
        body: entry.corpo,
        shortcut: entry.atalho ?? null,
        mostrar_na_barra: entry.mostrar_na_barra ?? true,
        ordem: index,
        midias: [],
      }));
      inserts.push(newRows);
      rows.push(...newRows);
      return { data: { aplicado: true, importadas: newRows.length }, error: null };
    } finally {
      release();
    }
  });

  return { linhas: rows, inserts, chamadas: calls };
}

function blueprint(entries: Row[], header: Row = {}) {
  return {
    // The constant, not the literal: the file and the test must move together.
    formato: BLUEPRINT_FORMAT,
    versao: 1,
    tipo: "respostas_rapidas",
    gerado_em: "2026-10-27T12:00:00.000Z",
    itens: entries,
    ...header,
  };
}

function request(body: unknown): Promise<NextRequest> {
  return requestWithSize("http://localhost/api/v1/message-templates/importar", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.guard.mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  });
  h.apoio.mockResolvedValue(null);
  h.audit.mockResolvedValue(undefined);
  h.marca.mockResolvedValue({ nome: "Acme CRM" });
});

describe("POST /message-templates/importar", () => {
  it("applies into an empty organization as shared replies, with empty media and file order", async () => {
    const db = fakeDb();

    const res = await POST(
      await request(
        blueprint([
          { titulo: "Boas-vindas", corpo: "Olá!", atalho: "bv", mostrar_na_barra: true },
          // a forged `ordem` in the file is ignored: the position rules.
          { titulo: "Price", corpo: "R$ ...", ordem: 137.5 },
        ]),
      ),
    );

    expect(res.status).toBe(201);
    expect((await res.json()).data).toEqual({
      importadas: 2,
      midias_importadas: 0,
      sem_texto: 0,
    });

    // A single operation: the route doesn't touch the table outside the RPC.
    expect(h.from).not.toHaveBeenCalled();
    expect(db.chamadas).toHaveLength(1);

    expect(db.inserts).toHaveLength(1);
    expect(db.inserts[0]).toEqual([
      {
        organization_id: ORG,
        owner_user_id: null,
        title: "Boas-vindas",
        body: "Olá!",
        shortcut: "bv",
        mostrar_na_barra: true,
        ordem: 0,
        midias: [],
      },
      {
        organization_id: ORG,
        owner_user_id: null,
        title: "Price",
        body: "R$ ...",
        shortcut: null,
        mostrar_na_barra: true,
        ordem: 1,
        midias: [],
      },
    ]);
  });

  it("an organization that already has shared replies refuses with 409 and inserts nothing", async () => {
    const db = fakeDb([
      { organization_id: ORG, owner_user_id: null, title: "Já existe", body: "", shortcut: null },
    ]);

    const res = await POST(await request(blueprint([{ titulo: "New", corpo: "x" }])));

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("state_conflict");
    expect(db.inserts).toHaveLength(0);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("the second POST of the same file refuses: import neither reapplies nor duplicates", async () => {
    const db = fakeDb();
    const file = blueprint([
      { titulo: "Uma", corpo: "a" },
      { titulo: "Duas", corpo: "b" },
    ]);

    const first = await POST(await request(file));
    const second = await POST(await request(file));

    expect(first.status).toBe(201);
    expect(second.status).toBe(409);
    // Two rows in the database, one insert: nothing was duplicated or overwritten.
    expect(db.linhas).toHaveLength(2);
    expect(db.inserts).toHaveLength(1);
  });

  it("two SIMULTANEOUS POSTs leave ONE copy: the second gets 409", async () => {
    const db = fakeDb();
    const file = blueprint([
      { titulo: "Uma", corpo: "a" },
      { titulo: "Duas", corpo: "b" },
      { titulo: "Três", corpo: "c" },
    ]);

    // No `await` between the two: this is the real race. Without the single operation,
    // both pass the check before any write shows up.
    const [a, b] = await Promise.all([POST(await request(file)), POST(await request(file))]);

    // The MEASUREMENT first: it's the number the defect moves (6 rows instead of 3
    // when both POSTs pass). Three rows, ONE insert.
    expect(db.linhas).toHaveLength(3);
    expect(db.inserts).toHaveLength(1);

    const statuses = [a.status, b.status].sort();
    // DECLARED: the second does NOT come in as a silent no-op — it gets the same 409
    // for "this organization already has shared quick replies".
    expect(statuses).toEqual([201, 409]);
    const loser = a.status === 409 ? a : b;
    expect((await loser.json()).error.code).toBe("state_conflict");

    // Both calls reached the function — the second waited for the lock and saw the
    // organization already taken (it wasn't barred before the database by chance).
    expect(db.chamadas).toHaveLength(2);
    expect(h.audit).toHaveBeenCalledTimes(1);
  });

  it("an audio-only reply doesn't enter the target and is counted in `sem_texto`", async () => {
    const db = fakeDb();

    const res = await POST(
      await request(
        blueprint([
          { titulo: "Uma", corpo: "a" },
          { titulo: "Duas", corpo: "b" },
          { titulo: "Três", corpo: "c" },
          { titulo: "Quatro", corpo: "d" },
          { titulo: "Cinco", corpo: "e" },
          // AUDIO resource at the source: a row with no text, with the file in
          // `midias` — which the blueprint doesn't take (the path belongs to another org).
          { titulo: "Áudio do consultório", corpo: "   ", atalho: "aud" },
        ]),
      ),
    );

    // The target gets 5, not 6: the audio item doesn't become an empty row.
    expect(db.linhas).toHaveLength(5);
    expect(db.linhas.filter((row) => row.body === "" || String(row.body).trim() === "")).toEqual(
      [],
    );
    expect(db.linhas.some((row) => row.title === "Áudio do consultório")).toBe(false);

    expect(res.status).toBe(201);
    expect((await res.json()).data).toEqual({
      importadas: 5,
      midias_importadas: 0,
      // The loss is DECLARED, not hidden.
      sem_texto: 1,
    });

    // The order closes 0..4 with no gap: the audio item leaves no empty position.
    expect(db.linhas.map((row) => row.ordem)).toEqual([0, 1, 2, 3, 4]);
  });

  it("a file with ONLY audio items is 422: there's nothing to apply", async () => {
    const db = fakeDb();

    const res = await POST(
      await request(
        blueprint([
          { titulo: "Audio 1", corpo: "" },
          { titulo: "Audio 2", corpo: "   " },
        ]),
      ),
    );

    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.message).toMatch(/audio/);
    expect(body.error.details).toEqual({ sem_texto: 2 });
    expect(db.chamadas).toHaveLength(0);
    expect(db.inserts).toHaveLength(0);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("a file from another version states the version, not 'invalid item'", async () => {
    const db = fakeDb();

    const res = await POST(await request(blueprint([{ titulo: "x", corpo: "y" }], { versao: 2 })));

    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.message).toMatch(/version/);
    expect(db.inserts).toHaveLength(0);
  });

  it("a file that isn't a blueprint and a blueprint of another type are refused", async () => {
    const db = fakeDb();

    const notABlueprint = await POST(await request({ itens: [{ titulo: "x" }] }));
    expect(notABlueprint.status).toBe(422);
    const refusal = await notABlueprint.json();
    expect(refusal.error.message).toMatch(/This file isn't a Acme CRM blueprint\./);
    // The refusal cites the organization's RESOLVED brand — neither a literal in the code,
    // nor the installation name when the reseller has its own.
    expect(refusal.error.message).toContain("Acme CRM");
    expect(h.marca).toHaveBeenCalledWith(ORG);

    const otherType = await POST(await request(blueprint([{ titulo: "x" }], { tipo: "funis_e_etapas" })));
    expect(otherType.status).toBe(422);
    expect((await otherType.json()).error.message).toMatch(/This blueprint isn't for quick replies\./);
    // Only the format refusal pays for reading the brand.
    expect(h.marca).toHaveBeenCalledTimes(1);

    expect(db.inserts).toHaveLength(0);
  });

  it("an item outside the POST limits is refused without inserting anything", async () => {
    const db = fakeDb();

    const res = await POST(await request(blueprint([{ titulo: "t".repeat(81), corpo: "x" }])));

    expect(res.status).toBe(422);
    expect(db.inserts).toHaveLength(0);
  });

  it("a list above the ceiling is refused with the sentence citing the limit, without inserting", async () => {
    const db = fakeDb();
    const entries = Array.from({ length: BLUEPRINT_ITEM_CAP + 1 }, (_, i) => ({
      titulo: `R${i}`,
      corpo: "x",
    }));

    const res = await POST(await request(blueprint(entries)));

    expect(res.status).toBe(422);
    // The sentence carries the ceiling number: whoever has 201 replies reads the right cause.
    expect((await res.json()).error.message).toContain(`from 1 to ${BLUEPRINT_ITEM_CAP}`);
    expect(db.inserts).toHaveLength(0);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("an empty list isn't a blueprint: nothing to apply", async () => {
    const db = fakeDb();

    const res = await POST(await request(blueprint([])));

    expect(res.status).toBe(422);
    expect(db.inserts).toHaveLength(0);
  });

  it("a body that isn't JSON is 400 and a large file is 413", async () => {
    const db = fakeDb();

    const invalid = await POST(await request("isto não é json"));
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error.code).toBe("invalid_request");

    const large = await POST(await request(" ".repeat(2 * 1024 * 1024 + 1)));
    expect(large.status).toBe(413);
    expect((await large.json()).error.code).toBe("payload_too_large");

    expect(db.inserts).toHaveLength(0);
  });

  it("a declared size above 2 MB is 413 before reading the body", async () => {
    const db = fakeDb();
    // Small, valid body, header declaring more than the ceiling: the only
    // way this request yields 413 is the route looking at the header before reading.
    const req = new NextRequest("http://localhost/api/v1/message-templates/importar", {
      method: "POST",
      body: JSON.stringify(blueprint([{ titulo: "x", corpo: "y" }])),
      headers: {
        "Content-Type": "application/json",
        "content-length": String(2 * 1024 * 1024 + 1),
      },
    });

    const res = await POST(req);

    expect(res.status).toBe(413);
    expect((await res.json()).error.code).toBe("payload_too_large");
    expect(db.inserts).toHaveLength(0);
  });

  it("the support guard bars before any database read", async () => {
    h.apoio.mockResolvedValue(
      new Response(JSON.stringify({ error: { code: "forbidden_scope" } }), { status: 403 }),
    );

    const res = await POST(await request(blueprint([{ titulo: "x" }])));

    expect(res.status).toBe(403);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("the audit counts what came in — and what was left out — without storing content", async () => {
    fakeDb();

    await POST(
      await request(
        blueprint([
          { titulo: "Script interno", corpo: "texto sensível" },
          { titulo: "Audio", corpo: "" },
        ]),
      ),
    );

    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "template.imported",
        organizationId: ORG,
        resourceType: "message_template",
        metadata: expect.objectContaining({ total: 1, midias_importadas: 0, sem_texto: 1 }),
      }),
    );
    const logged = JSON.stringify(h.audit.mock.calls[0]?.[0]);
    expect(logged).not.toContain("Script interno");
    expect(logged).not.toContain("texto sensível");
  });
});

describe("the import operation is atomic — and the baseline mirrors it", () => {
  it("the function exists in the baseline, takes the lock PER ORGANIZATION and writes in the same function", () => {
    // Control: without the file, `readFileSync` would blow up — never a mute green.
    expect(existsSync("supabase/baseline.sql")).toBe(true);
    const sqlSource = readFileSync("supabase/baseline.sql", "utf8");

    expect(sqlSource).toContain("CREATE OR REPLACE FUNCTION public.fn_import_quick_reply_blueprint");
    // The lock is per ORGANIZATION: neither per actor nor per file — two people
    // importing at the same time dispute the same resource.
    expect(sqlSource).toMatch(/pg_advisory_xact_lock\(\s*hashtextextended\(\s*p_org/);
    // The check and the write are INSIDE the function: that's what puts them in
    // the same transaction (and therefore under the same lock).
    expect(sqlSource).toContain("insert into public.message_templates");
    expect(sqlSource).toMatch(/pg_advisory_xact_lock[\s\S]*insert into public\.message_templates/);
  });

  it("the original migration is preserved in history and the baseline keeps the lock", () => {
    expect(existsSync(MIGRATION)).toBe(true);
    const migrationSql = readFileSync(MIGRATION, "utf8");
    expect(migrationSql).toMatch(/pg_advisory_xact_lock[\s\S]*insert into public\.message_templates/);
    expect(readFileSync("supabase/baseline.sql", "utf8")).toContain(
      "CREATE OR REPLACE FUNCTION public.fn_import_quick_reply_blueprint",
    );
  });
});
