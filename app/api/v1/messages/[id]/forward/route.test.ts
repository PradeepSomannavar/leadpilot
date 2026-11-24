import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/inbox/encaminhar-mensagem", () => ({ encaminharMensagem: vi.fn() }));

import { ApiError } from "@/lib/api/types";
import { requireRole } from "@/lib/auth/require-role";
import { encaminharMensagem } from "@/lib/inbox/encaminhar-mensagem";
import { createClient } from "@/lib/supabase/server";

import { POST } from "./route";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const MENSAGEM = "22222222-2222-4222-8222-222222222222";
const DESTINO = "44444444-4444-4444-8444-444444444444";
const OUTRO_DESTINO = "55555555-5555-4555-8555-555555555555";
const CHAVE = "aaaaaaa1-1111-4111-8111-111111111111";

const mockedEncaminhar = vi.mocked(encaminharMensagem);

type Linha = Record<string, unknown>;

/** The chain `comIdempotencia` builds, over an in-memory table. */
function fakeDatabase() {
  const rows: Linha[] = [];
  const from = () => {
    const eq: Array<[string, unknown]> = [];
    let gt: [string, unknown] | null = null;
    let patch: Linha | null = null;
    let inserindo: Linha | null = null;
    const matches = (l: Linha) =>
      eq.every(([c, v]) => l[c] === v) && (gt ? String(l[gt[0]]) > String(gt[1]) : true);
    const apply = () => {
      if (patch) for (const l of rows.filter(matches)) Object.assign(l, patch);
      if (inserindo) rows.push(inserindo);
      patch = inserindo = null;
    };
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = (c: string, v: unknown) => (eq.push([c, v]), b);
    b.is = (c: string, v: unknown) => (eq.push([c, v]), b);
    b.gt = (c: string, v: unknown) => ((gt = [c, v]), b);
    b.insert = (l: Linha) => ((inserindo = l), b);
    b.update = (p: Linha) => ((patch = p), b);
    b.maybeSingle = async () => (apply(), { data: rows.find(matches) ?? null, error: null });
    b.single = async () => {
      apply();
      const l = rows.find(matches);
      return { data: l ?? null, error: l ? null : { message: "no rows" } };
    };
    b.then = (comOk: (v: unknown) => unknown, comErro: (e: unknown) => unknown) => {
      apply();
      return Promise.resolve({ data: null, error: null }).then(comOk, comErro);
    };
    return b;
  };
  return { from };
}

function pedido(key: string | null, destination = DESTINO): NextRequest {
  return new NextRequest(`http://localhost/api/v1/messages/${MENSAGEM}/forward`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
    body: JSON.stringify({ conversation_id: destination }),
  });
}

const ctx = { params: Promise.resolve({ id: MENSAGEM }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "pt-BR" },
    org: { orgId: ORG_ID },
  } as never);
  vi.mocked(createClient).mockResolvedValue(fakeDatabase() as never);
  mockedEncaminhar.mockResolvedValue({ id: "m-novo", status: "sent" } as never);
});

describe("POST /api/v1/messages/[id]/forward — idempotency", () => {
    it("same key and same destination: TWO calls, ONE forward, the SAME response", async () => {
    const firstResponse = await POST(pedido(CHAVE), ctx);
    const secondResponse = await POST(pedido(CHAVE), ctx);

    expect(firstResponse.status).toBe(201);
    expect(secondResponse.status).toBe(201);
    expect(mockedEncaminhar).toHaveBeenCalledTimes(1);
    expect(await secondResponse.json()).toEqual(await firstResponse.json());
  });

    it("same key with another destination: 409 idempotency_conflict, without forwarding again", async () => {
    await POST(pedido(CHAVE), ctx);
    const res = await POST(pedido(CHAVE, OUTRO_DESTINO), ctx);

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("idempotency_conflict");
    expect(mockedEncaminhar).toHaveBeenCalledTimes(1);
  });

    it("a key that isn't a UUID: 400 and nothing is forwarded", async () => {
    const res = await POST(pedido("nao-e-uuid"), ctx);
    expect(res.status).toBe(400);
    expect(mockedEncaminhar).not.toHaveBeenCalled();
  });

    it("without a key: forwards on every call (the usual path)", async () => {
    await POST(pedido(null), ctx);
    await POST(pedido(null), ctx);
    expect(mockedEncaminhar).toHaveBeenCalledTimes(2);
  });

    it("the refusal relays `details` (the 24h window promises `use: \"template\"`)", async () => {
    mockedEncaminhar.mockRejectedValueOnce(
      new ApiError(422, "window_closed", { use: "template" }, "req", "Janela fechada."),
    );
    const res = await POST(pedido(null), ctx);
    expect(res.status).toBe(422);
    expect((await res.json()).error.details).toEqual({ use: "template" });
  });
});
