import { beforeEach, describe, expect, it, vi } from "vitest";

import type { NextRequest } from "next/server";

import { POST } from "@/app/api/v1/conversations/[id]/notes/route";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const ORG = "org-0001";
const CONVERSATION = "conv-0001";
const AUTHOR = "autor-0001";
const ANA_LIMA = "ana-lima-0001";
const ANA_SOUZA = "ana-souza-0002";
const CARLOS = "carlos-0003";

const MEMBERS: Record<string, { email: string; full_name: string }> = {
  [AUTHOR]: { email: "autor@clinica.com", full_name: "Autor da Nota" },
  [ANA_LIMA]: { email: "ana.lima@clinica.com", full_name: "Ana Lima" },
  [ANA_SOUZA]: { email: "souza@clinica.com", full_name: "Ana Souza" },
  [CARLOS]: { email: "carlos@clinica.com", full_name: "Carlos Dias" },
};

interface Emissao {
  nome: string;
  args: Record<string, unknown>;
}

let emissEs: Emissao[];
let idasToAuth: string[];


function clientFalse() {
  return {
    from(table: string) {
      if (table === "conversations") {
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: async () => ({ data: { id: CONVERSATION }, error: null }),
        };
        return chain;
      }
      if (table === "conversation_notes") {
        const chain = {
          insert: () => chain,
          select: () => chain,
          single: async () => ({ data: { id: "nota-0001", conversation_id: CONVERSATION }, error: null }),
        };
        return chain;
      }
      throw new Error(`[teste] tabela inesperada na rota de notas: ${table}`);
    },
  };
}


function adminFalse() {
  return {
    from(table: string) {
      if (table !== "user_organizations") {
        throw new Error(`[teste] tabela inesperada no admin: ${table}`);
      }
      const chain = {
        select: () => chain,
        eq: () => chain,
        is: async () => ({ data: Object.keys(MEMBERS).map((user_id) => ({ user_id })), error: null }),
      };
      return chain;
    },
    auth: {
      admin: {
        getUserById: async (id: string) => {
          idasToAuth.push(id);
          const u = MEMBERS[id];
          return {
            data: {
              user: { id, email: u?.email ?? null, user_metadata: { full_name: u?.full_name ?? null } },
            },
          };
        },
      },
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      emissEs.push({ nome: name, args });
      return { data: null, error: null };
    },
  };
}

async function createNote(body: string): Promise<Response> {
  const req = new Request("http://localhost/api/v1/conversations/conv-0001/notes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ body }),
  });
  return POST(req as unknown as NextRequest, { params: Promise.resolve({ id: CONVERSATION }) });
}

const alvos = () =>
  emissEs.map((e) => (e.args.p_payload as { to_user_id: string }).to_user_id).sort();

beforeEach(() => {
  vi.clearAllMocks();
  emissEs = [];
  idasToAuth = [];
  vi.mocked(requireSupportWrite).mockResolvedValue(null as never);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG, role: "agent", name: "Clínica" },
    user: { id: AUTHOR, idioma: "en", full_name: "Autor da Nota" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createClient).mockResolvedValue(clientFalse() as never);
  vi.mocked(createAdminClient).mockReturnValue(adminFalse() as never);
});

describe("POST /notes — attendant mention (#2372)", () => {
  it("structural body → sends to the CHOSEN id, never to the colleague with the same name", async () => {
    const answer = await createNote(`Fala com @[Ana Lima](mencao:${ANA_LIMA}) sobre o orçamento.`);

    expect(answer.status).toBe(201);
    expect(emissEs.map((e) => e.nome)).toEqual(["emit_event"]);
    expect(alvos()).toEqual([ANA_LIMA]);
    expect(alvos()).not.toContain(ANA_SOUZA);


    expect(idasToAuth).toEqual([]);
  });

  it("the warning preview comes out READIBLE: `@Ana Lima`, without token remainder", async () => {
    await createNote(`Fala com @[Ana Lima](mencao:${ANA_LIMA}) sobre o orçamento.`);

    const payload = emissEs[0]!.args.p_payload as { body_preview: string; conversation_id: string };
    expect(payload.body_preview).toBe("Fala com @Ana Lima sobre o orçamento.");
    expect(payload.body_preview).not.toContain("mencao:");
    expect(payload.conversation_id).toBe(CONVERSATION);
  });

  it("handwritten note continues to notify in the usual textual way", async () => {
    await createNote("fala com @carlos sobre o orçamento");

    expect(alvos()).toEqual([CARLOS]);

    expect(idasToAuth).toEqual([ANA_LIMA, ANA_SOUZA, CARLOS]);
  });

  it("id OUTSIDE the company in the token does not generate a warning or a trip to auth", async () => {
    const answer = await createNote("olha isso @[Intrusa](mencao:outra-org-0009)");

    expect(answer.status).toBe(201);
    expect(emissEs).toEqual([]);
    expect(idasToAuth).toEqual([]);
  });

  it("whoever writes the note does not notify himself by the token", async () => {
    await createNote(`lembrete para @[Autor](mencao:${AUTHOR})`);
    expect(emissEs).toEqual([]);
  });

  it("without any mention, does not emit anything", async () => {
    await createNote("cliente ligou reclamando");
    expect(emissEs).toEqual([]);
  });

  it("the DELETED mention leaves no trace: the body that arrives without it does not notify anyone (#2463)", async () => {
    await createNote("fala com sobre o orçamento");

    expect(emissEs).toEqual([]);
    expect(idasToAuth).toEqual([]);
  });

  it("two mentions, one removed before saving: only the id that remained in the body is notified", async () => {
    await createNote(`fala com @[Ana Lima](mencao:${ANA_LIMA}) e sobre o orçamento`);

    expect(alvos()).toEqual([ANA_LIMA]);
    expect(alvos()).not.toContain(CARLOS);
  });
});
