import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  role: "manager" as string,
  settings: {} as Record<string, unknown>,
  message: null as Record<string, unknown> | null,
  /** Filters applied in the LAST query to `messages` — that's what proves isolation. */
  filtrosDaMensagem: [] as Array<[string, unknown]>,
  /** Support guard response; `null` = follow-along allowed. */
  bloqueioDeSuporte: null as Response | null,
  audit: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/impersonate/support", () => ({
  requireSupportWrite: async () => state.bloqueioDeSuporte,
}));

vi.mock("@/lib/auth/require-role", async () => {
  const { ROLE_RANK } = await import("@/lib/auth/types");
  return {
    requireRole: async (min: keyof typeof ROLE_RANK) =>
      (ROLE_RANK[state.role as keyof typeof ROLE_RANK] ?? 0) >= ROLE_RANK[min]
        ? {
            ok: true,
            user: { id: "usuario-1", idioma: "pt-BR" },
            org: { orgId: "org-1", role: state.role },
          }
        : { ok: false, response: new Response(null, { status: 403 }) },
  };
});

vi.mock("@/lib/audit", () => ({
  audit: async (entry: Record<string, unknown>) => {
    state.audit.push(entry);
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const filters: Array<[string, unknown]> = [];
      const q = {
        select: () => q,
        eq: (col: string, val: unknown) => {
          filters.push([col, val]);
          return q;
        },
        maybeSingle: async () => {
          if (table === "organizations") {
            return { data: { settings: state.settings }, error: null };
          }
          if (table === "messages") {
            state.filtrosDaMensagem = [...filters];
            const matches =
              state.message !== null &&
              filters.every(([col, val]) => state.message?.[col] === val);
            return { data: matches ? state.message : null, error: null };
          }
          return { data: null, error: null };
        },
      };
      return q;
    },
  }),
}));

import { POST } from "./route";

const id = "22222222-2222-4222-8222-222222222222";
const ctx = { params: Promise.resolve({ id }) };
const url = `http://localhost/api/v1/messages/${id}/texto-retido`;

/** FICTIONAL text: nothing real from a customer goes into a test (rule from #4500). */
const TEXTO_FICTICIO = "combinado fictício de teste, 3 caixas";

const deletedMessage = () => ({
  id,
  organization_id: "org-1",
  conversation_id: "conversa-1",
  direction: "inbound",
  body: TEXTO_FICTICIO,
  media_derived_text: null,
  revoked_at: "2026-11-10T12:00:00.000Z",
});

beforeEach(() => {
  state.role = "manager";
  state.settings = {};
  state.message = deletedMessage();
  state.filtrosDaMensagem = [];
  state.bloqueioDeSuporte = null;
  state.audit.length = 0;
});

describe("read-only administrative follow-along", () => {
    it("the effect guard refuses BEFORE reading the message and auditing", async () => {
    state.settings = { texto_retido: { perfis: ["manager"] } };
    state.bloqueioDeSuporte = new Response("{}", { status: 403 });

    const res = await POST(new NextRequest(url, { method: "POST" }), ctx);

    expect(res.status).toBe(403);
    expect(state.filtrosDaMensagem).toEqual([]);
    expect(state.audit.length).toBe(0);
  });
});

describe("with permission", () => {
    it("returns the text when the role is authorized in the organization", async () => {
    state.settings = { texto_retido: { perfis: ["manager"] } };
    const res = await POST(new NextRequest(url, { method: "POST" }), ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { texto?: string } };
    expect(body.data?.texto).toBe(TEXTO_FICTICIO);
  });
});

describe("without permission", () => {
    it("denies with the EMPTY list — today's case, before anyone configures it", async () => {
    const res = await POST(new NextRequest(url, { method: "POST" }), ctx);
    expect(res.status).toBe(403);
  });

    it("denies when the list has another role", async () => {
    state.role = "agent";
    state.settings = { texto_retido: { perfis: ["admin"] } };
    const res = await POST(new NextRequest(url, { method: "POST" }), ctx);
    expect(res.status).toBe(403);
  });

    it("the response does NOT carry the text — neither in an extra field nor in an error message", async () => {
    const res = await POST(new NextRequest(url, { method: "POST" }), ctx);
    const bruto = await res.text();
    expect(bruto).not.toContain(TEXTO_FICTICIO);
    expect(bruto.toLowerCase()).toContain("permission");
  });
});

describe("Read-only role (viewer)", () => {
  const lastEntry = () => state.audit[state.audit.length - 1] ?? {};

    it("a viewer listed gets the text, and the click is audited as revealed", async () => {
    state.role = "viewer";
    state.settings = { texto_retido: { perfis: ["viewer"] } };

    const res = await POST(new NextRequest(url, { method: "POST" }), ctx);

    expect(res.status).toBe(200);
    expect(((await res.json()) as { data?: { texto?: string } }).data?.texto).toBe(TEXTO_FICTICIO);
    expect(lastEntry().action).toBe("message.retained_text_revealed");
    expect(lastEntry().metadata).toMatchObject({ role: "viewer", result: "revelado" });
  });

    it("a viewer outside the list is denied WITHOUT the text, and the denied click stays in the trail", async () => {
    state.role = "viewer";
    state.settings = { texto_retido: { perfis: ["admin"] } };

    const res = await POST(new NextRequest(url, { method: "POST" }), ctx);

    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain(TEXTO_FICTICIO);
    expect(lastEntry().action).toBe("message.retained_text_denied");
    expect(lastEntry().metadata).toMatchObject({ role: "viewer", result: "negado" });
  });
});

describe("another organization", () => {
    it("another tenant's message doesn't leave, even with the role authorized", async () => {
    state.settings = { texto_retido: { perfis: ["manager"] } };
    state.message = { ...deletedMessage(), organization_id: "org-2" };

    const res = await POST(new NextRequest(url, { method: "POST" }), ctx);
    const bruto = await res.text();

    expect(res.status).toBe(409);
    expect(bruto).not.toContain(TEXTO_FICTICIO);
    // The organization filter is the gate: without it the other company's row comes through.
    expect(state.filtrosDaMensagem).toContainEqual(["organization_id", "org-1"]);
  });
});

describe("text unavailable", () => {
    it("a deleted message without a body answers unavailable", async () => {
    state.settings = { texto_retido: { perfis: ["manager"] } };
    state.message = { ...deletedMessage(), body: null };

    const res = await POST(new NextRequest(url, { method: "POST" }), ctx);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error?: { code?: string } }).error?.code).toBe(
      "texto_indisponivel",
    );
  });

    it("a message that wasn't deleted isn't revealed by this gate", async () => {
    state.settings = { texto_retido: { perfis: ["manager"] } };
    state.message = { ...deletedMessage(), revoked_at: null };

    const res = await POST(new NextRequest(url, { method: "POST" }), ctx);
    expect(res.status).toBe(409);
  });

    it("a message deleted by the attendant isn't revealed by this gate", async () => {
    state.settings = { texto_retido: { perfis: ["manager"] } };
    state.message = { ...deletedMessage(), direction: "outbound" };

    const res = await POST(new NextRequest(url, { method: "POST" }), ctx);
    expect(res.status).toBe(409);
  });
});

describe("audit of each click", () => {
  const lastEntry = () => state.audit[state.audit.length - 1] ?? {};

    it("revealed audits user, organization, conversation, message and result", async () => {
    state.settings = { texto_retido: { perfis: ["manager"] } };
    await POST(new NextRequest(url, { method: "POST" }), ctx);

    const entry = lastEntry();
    expect(entry.action).toBe("message.retained_text_revealed");
    expect(entry.actorUserId).toBe("usuario-1");
    expect(entry.organizationId).toBe("org-1");
    expect(entry.resourceType).toBe("message");
    expect(entry.resourceId).toBe(id);
    expect(entry.metadata).toMatchObject({
      conversation_id: "conversa-1",
      message_id: id,
      result: "revelado",
      role: "manager",
    });
  });

    it("DENIED also audits — and with no content at all in the metadata", async () => {
    await POST(new NextRequest(url, { method: "POST" }), ctx);

    const entry = lastEntry();
    expect(entry.action).toBe("message.retained_text_denied");
    expect(entry.metadata).toMatchObject({ result: "negado", message_id: id });
    expect(JSON.stringify(entry)).not.toContain(TEXTO_FICTICIO);
  });

    it("UNAVAILABLE also audits", async () => {
    state.settings = { texto_retido: { perfis: ["manager"] } };
    state.message = { ...deletedMessage(), body: null };
    await POST(new NextRequest(url, { method: "POST" }), ctx);

    expect(lastEntry().action).toBe("message.retained_text_unavailable");
    expect(lastEntry().metadata).toMatchObject({ result: "indisponivel" });
  });

    it("none of the three trails copies the text", async () => {
    state.settings = { texto_retido: { perfis: ["manager"] } };
    await POST(new NextRequest(url, { method: "POST" }), ctx);
    state.message = { ...deletedMessage(), body: null };
    await POST(new NextRequest(url, { method: "POST" }), ctx);
    state.settings = {};
    await POST(new NextRequest(url, { method: "POST" }), ctx);

    expect(state.audit.length).toBe(3);
    expect(JSON.stringify(state.audit)).not.toContain(TEXTO_FICTICIO);
  });
});
