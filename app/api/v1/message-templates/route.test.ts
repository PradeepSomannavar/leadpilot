
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  guard: vi.fn(),
  apoio: vi.fn(),
  audit: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.guard }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: h.apoio }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: h.from }) }));

import { POST } from "@/app/api/v1/message-templates/route";

const ORG = "b7c30000-0000-4000-8000-000000000001";
const USER = "b7c30000-0000-4000-8000-000000000002";
const KEY = "b7c30000-0000-4000-8000-000000000003";

type Row = Record<string, unknown>;

/** Stateful fake of the two tables the route touches. */
function fakeDb() {
  const templatesTable: Row[] = [];
  const receipts: Row[] = [];
  let sequence = 0;

  h.from.mockImplementation((table: string) => {
    if (table === "message_templates") {
      // The read of the FIRST of the list (the creation is born one step above it).
      const readQuery = {
        select: () => readQuery,
        eq: () => readQuery,
        order: () => readQuery,
        limit: () => readQuery,
        maybeSingle: async () => {
          const [first] = [...templatesTable].sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
          return { data: first ? { sort_order: first.sort_order } : null, error: null };
        },
      };
      return {
        ...readQuery,
        insert: (row: Row) => ({
          select: () => ({
            single: async () => {
              const created = { id: `tpl-${++sequence}`, ...row };
              templatesTable.push(created);
              return { data: created, error: null };
            },
          }),
        }),
      };
    }
    const filters: Array<[string, unknown]> = [];
    let greaterThan: [string, unknown] | null = null;
    let patch: Row | null = null;
    const matching = () =>
      receipts.filter(
        (r) =>
          filters.every(([c, v]) => r[c] === v) &&
          (greaterThan ? String(r[greaterThan[0]]) > String(greaterThan[1]) : true),
      );
    const applyPatch = () => {
      const targets = matching();
      for (const target of targets) Object.assign(target, patch);
      return targets;
    };
    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return builder;
      },
      gt: (column: string, value: unknown) => {
        greaterThan = [column, value];
        return builder;
      },
      maybeSingle: async () => {
        if (patch) {
          const targets = applyPatch();
          return { data: targets[0] ? { id: targets[0].id } : null, error: null };
        }
        return { data: matching()[0] ?? null, error: null };
      },
      insert: async (row: Row) => {
        receipts.push({ id: `recibo-${++sequence}`, ...row });
        return { error: null };
      },
      update: (values: Row) => {
        patch = values;
        return builder;
      },
      then: (onResolve?: ((v: unknown) => unknown) | null) => {
        applyPatch();
        return Promise.resolve({ data: null, error: null }).then(onResolve ?? ((v) => v));
      },
    };
    return builder;
  });

  return { templates: templatesTable, recibos: receipts };
}

function request(body: unknown, key?: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (key) headers["Idempotency-Key"] = key;
  return new NextRequest("http://localhost/api/v1/message-templates", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

const BODY = { title: "Boas-vindas", body: "Olá! Como podemos ajudar?" };

beforeEach(() => {
  vi.resetAllMocks();
  h.guard.mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt" },
    org: { orgId: ORG, role: "agent" },
  });
  h.apoio.mockResolvedValue(null);
});

describe("POST /api/v1/message-templates — idempotency", () => {
  it("(1) same key and same body: creates ONE template and responds the same both times", async () => {
    const fake = fakeDb();

    const first = await POST(request(BODY, KEY));
    const secondResponse = await POST(request(BODY, KEY));

    expect(first.status).toBe(201);
    expect(secondResponse.status).toBe(201);
    expect(fake.templates).toHaveLength(1);
    expect((await first.json()).data.id).toBe((await secondResponse.json()).data.id);
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect(fake.recibos).toHaveLength(1);
  });

  it("(2) same key and different body: 409 idempotency_conflict, without creating again", async () => {
    const fake = fakeDb();

    await POST(request(BODY, KEY));
    const conflict = await POST(request({ ...BODY, title: "Outro assunto" }, KEY));

    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error.code).toBe("idempotency_conflict");
    expect(fake.templates).toHaveLength(1);
    expect(fake.recibos).toHaveLength(1);
  });

  it("(3) without the key: the previous behavior — creates and writes no receipt", async () => {
    const fake = fakeDb();

    const response = await POST(request(BODY));

    expect(response.status).toBe(201);
    expect(fake.templates).toHaveLength(1);
    expect(fake.recibos).toHaveLength(0);
  });

  it("(4) a key that isn't a UUID: 400 before any effect, and no receipt", async () => {
    const fake = fakeDb();

    const response = await POST(request(BODY, "nao-e-uuid"));

    expect(response.status).toBe(400);
    expect(fake.templates).toHaveLength(0);
    expect(fake.recibos).toHaveLength(0);
  });

  it("(5) an AUDIO resource is born as a row without text and without a media column", async () => {
    const fake = fakeDb();

    const response = await POST(request({ title: "Áudio preço", body: "" }));

    expect(response.status).toBe(201);
    expect(fake.templates[0]).toMatchObject({ title: "Áudio preço", body: "", media: [] });
    expect(fake.templates[0]).not.toHaveProperty("media_path");
    expect(fake.templates[0]).not.toHaveProperty("tipo");
  });

  it("(6) a media field in the CREATION body is ignored (media only through the upload route)", async () => {
    const fake = fakeDb();

    // Accepting a path here would be accepting a file nobody checked —
    // the same reason `midias` doesn't enter the creation POST.
    const response = await POST(
      request({ ...BODY, media_path: "org/recursos/preco.ogg", media_mime: "audio/ogg" }),
    );

    expect(response.status).toBe(201);
    expect(fake.templates[0]).toMatchObject({ media: [] });
    expect(fake.templates[0]).not.toHaveProperty("media_path");
  });
});
