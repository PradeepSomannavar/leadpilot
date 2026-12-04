// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";
import { NextRequest } from "next/server";

import { DELETE, GET, POST } from "@/app/api/v1/settings/sons/route";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";

interface Database {
  settings: Record<string, unknown> | null;
  erroNaLeitura?: boolean;
  updates: Array<Record<string, unknown>>;
  subidos: string[];
  removidos: string[];
  assinados: string[];
}

function fakeAdmin(b: Database) {
  return {
    from(table: string) {
      expect(table).toBe("organizations");
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          expect([column, value]).toEqual(["id", ORG]);
          return chain;
        },
        maybeSingle: async () =>
          b.erroNaLeitura
            ? { data: null, error: { message: "timeout" } }
            : { data: { settings: b.settings }, error: null },
        update: (row: Record<string, unknown>) => {
          b.updates.push(row);
          return { eq: async () => ({ error: null }) };
        },
      };
      return chain;
    },
    storage: {
      from: () => ({
        upload: async (path: string) => {
          b.subidos.push(path);
          return { error: null };
        },
        remove: async (paths: string[]) => {
          b.removidos.push(...paths);
          return { error: null };
        },
        createSignedUrl: async (path: string) => {
          b.assinados.push(path);
          return { data: { signedUrl: `https://assinada/${path}` }, error: null };
        },
      }),
    },
  };
}

function database(settings: Record<string, unknown> | null, extra: Partial<Database> = {}): Database {
  const b: Database = { settings, updates: [], subidos: [], removidos: [], assinados: [], ...extra };
  vi.mocked(createAdminClient).mockReturnValue(fakeAdmin(b) as never);
  return b;
}

function session() {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  } as never);
}

const WAV = new Uint8Array([...Array.from("RIFF", (c) => c.charCodeAt(0)), 0, 0, 0, 0, ...Array.from("WAVE", (c) => c.charCodeAt(0)), ...Array(32).fill(0)]);

function upload(type: string, bytes: Uint8Array<ArrayBuffer>, name = "som.mp3", headers: Record<string, string> = {}) {
  const form = new FormData();
  form.append("tipo", type);
  form.append("arquivo", new File([new Uint8Array(bytes)], name));
  return pedidoComTamanho("http://localhost/api/v1/settings/sons", { method: "POST", body: form, headers });
}

beforeEach(() => {
  vi.mocked(requireRole).mockReset();
  session();
});

describe("POST /api/v1/settings/sons", () => {
  it("requires manager — and it's the route that says it, not the screen", async () => {
    database({});
    await POST(await upload("venda", WAV));
    expect(vi.mocked(requireRole).mock.calls[0]![0]).toBe("manager");
  });

  it("accepted by bytes: WAV with name .mp3 enters as .wav, under the organization folder", async () => {
    const b = database({ outra_chave: 1, sons_de_aviso: { pessoa: `${ORG}/pessoa-x.ogg` } });
    const r = await POST(await upload("venda", WAV, "qualquer.mp3"));
    expect(r.status).toBe(201);
    expect(b.subidos).toHaveLength(1);
    expect(b.subidos[0]).toMatch(new RegExp(`^${ORG}/venda-[0-9a-f-]{36}\\.wav$`));

    expect(b.updates[0]).toEqual({
      settings: { outra_chave: 1, sons_de_aviso: { pessoa: `${ORG}/pessoa-x.ogg`, venda: b.subidos[0] } },
    });
  });

  it("the previous sound comes out AFTER the new one is recorded", async () => {
    const b = database({ sons_de_aviso: { venda: `${ORG}/venda-velho.mp3` } });
    await POST(await upload("venda", WAV));
    expect(b.updates).toHaveLength(1);
    expect(b.removidos).toEqual([`${ORG}/venda-velho.mp3`]);
  });

  it("text with .mp3 extension is rejected (415) and nothing goes up", async () => {
    const b = database({});
    const text = new TextEncoder().encode("isto não é áudio nenhum, só texto");
    const r = await POST(await upload("venda", text, "som.mp3"));
    expect(r.status).toBe(415);
    expect(b.subidos).toHaveLength(0);
    expect(b.updates).toHaveLength(0);
  });

  it("unknown warning type is refused (400)", async () => {
    const b = database({});
    const r = await POST(await upload("qualquer", WAV));
    expect(r.status).toBe(400);
    expect(b.subidos).toHaveLength(0);
  });

  it("Content-Length declared above ceiling is refused (413) before reading body", async () => {
    const b = database({});
    const r = await POST(await upload("venda", WAV, "som.wav", { "content-length": String(5 * 1024 * 1024) }));
    expect(r.status).toBe(413);
    expect(b.subidos).toHaveLength(0);
  });

  it("reading of settings that FAILED does not turn into empty settings: 500, nothing goes up, nothing is rewritten", async () => {
    const b = database({ outra_chave: 1 }, { erroNaLeitura: true });
    const r = await POST(await upload("venda", WAV));
    expect(r.status).toBe(500);
    expect(b.subidos).toHaveLength(0);
    expect(b.updates).toHaveLength(0);
  });
});

describe("DELETE /api/v1/settings/sons", () => {
  it("returns to system sound: remove the key, keep the rest and delete the file", async () => {
    const b = database({ outra_chave: 1, sons_de_aviso: { venda: `${ORG}/venda-a.mp3`, pessoa: `${ORG}/pessoa-b.mp3` } });
    const r = await DELETE(new NextRequest("http://localhost/api/v1/settings/sons?tipo=venda", { method: "DELETE" }));
    expect(r.status).toBe(200);
    expect(vi.mocked(requireRole).mock.calls[0]![0]).toBe("manager");
    expect(b.updates[0]).toEqual({ settings: { outra_chave: 1, sons_de_aviso: { pessoa: `${ORG}/pessoa-b.mp3` } } });
    expect(b.removidos).toEqual([`${ORG}/venda-a.mp3`]);
  });

  it("Failed read: 500 and nothing is rewritten", async () => {
    const b = database({ outra_chave: 1 }, { erroNaLeitura: true });
    const r = await DELETE(new NextRequest("http://localhost/api/v1/settings/sons?tipo=venda", { method: "DELETE" }));
    expect(r.status).toBe(500);
    expect(b.updates).toHaveLength(0);
  });
});

describe("GET /api/v1/settings/sons", () => {
  it("any member listens; path from ANOTHER organization is never signed", async () => {
    const b = database({ sons_de_aviso: { venda: `${ORG}/venda-a.mp3`, pessoa: `${OTHER}/pessoa-b.mp3` } });
    const r = await GET();
    expect(vi.mocked(requireRole).mock.calls[0]![0]).toBe("viewer");
    const body = (await r.json()) as { data: Record<string, string | null> };
    expect(body.data).toEqual({ venda: `https://assinada/${ORG}/venda-a.mp3`, pessoa: null });
    expect(b.assinados).toEqual([`${ORG}/venda-a.mp3`]);
  });
});
