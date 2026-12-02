import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { previewFrom } from "@/app/api/v1/messages/_handler";
import { POST as ocultar, DELETE as restaurar } from "@/app/api/v1/messages/[id]/hide/route";
import { DELETE as apagar } from "@/app/api/v1/messages/[id]/route";
import { CHAVE_DAS_MENCOES, textoComMencoesResolvidas } from "@/lib/messaging/mencoes-de-grupo";
import type { RemetenteDeGrupo } from "@/lib/messaging/remetente-de-grupo";
import { previaDaMensagem } from "@/lib/messaging/previa-da-mensagem";

const ORG = "11111111-1111-4111-8111-111111111111";
const MSG = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: "55555555-5555-4555-8555-555555555555", idioma: "pt-BR" },
    org: { orgId: "11111111-1111-4111-8111-111111111111", name: "Org", role: "admin" },
  })),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/channels", () => ({
  CHANNEL_SESSION_REF_COLUMNS: "id, provider",
  transportaMensagem: () => true,
  resolveSessionRef: () => ({ id: "sessao" }),
  getAdapter: () => ({
    editMessage: vi.fn(async () => undefined),
    revokeMessage: vi.fn(async () => undefined),
    isConfigured: () => true,
    resolveRecipient: () => "5531999998888@c.us",
  }),
}));


let writes: { payload: unknown; filtros: [string, unknown][] }[] = [];
let message: Record<string, unknown> = {};
let conversationIsGroup = false;

function query(table: string) {
  let op = "select";
  let payload: unknown;
  const filters: [string, unknown][] = [];
  const row = (): unknown => {
    if (table === "messages") return op === "update" ? { id: MSG } : message;
    if (table === "conversations") return { id: CONV, contact_id: "c", is_group: conversationIsGroup, channel_session_id: SESSION };
    if (table === "channel_sessions") return { id: SESSION, provider: "waha", archived_at: null };
    return { phone_number: "+5531999998888", wa_identity: null, wa_lid: null };
  };
  const q: Record<string, unknown> = {
    select: () => q,
    order: () => q,
    limit: () => q,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return q;
    },
    update: (p: unknown) => {
      op = "update";
      payload = p;
      if (table === "conversations") writes.push({ payload, filtros: filters });
      return q;
    },

    maybeSingle: async () => ({ data: row(), error: null }),
    then: (ok: (v: unknown) => unknown) => ok({ data: null, error: null }),
  };
  return q;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: (t: string) => query(t) }),
}));

const order = (metodo: string) =>
  new NextRequest(`https://crm.exemplo/api/v1/messages/${MSG}`, { method: metodo });
const params = { params: Promise.resolve({ id: MSG }) };

beforeEach(() => {
  writes = [];
  conversationIsGroup = false;
});

describe("sending by CRM records the same preview as ingestion", () => {
  it("image without caption becomes 'Image', not `[image]`", () => {
    expect(previewFrom({ type: "image", media_storage_path: "org/x.jpg" })).toBe("Image");
  });

  it("image with caption shows the caption", () => {
    expect(previewFrom({ type: "image", media_url: "https://x/y.jpg", body: "olha a foto" })).toBe("olha a foto");
  });

  it("no body and no media, there is no preview", () => {
    expect(previewFrom({ type: "image" })).toBe("");
  });
});

describe("hide and restore match the preview that the ingestion recorded", () => {
  beforeEach(() => {
    message = {
      id: MSG, organization_id: ORG, conversation_id: CONV, direction: "inbound",
      body: null, type: "image", metadata: {}, revoked_at: null,
    };
  });

  it("hide received image without caption searches for 'Image' in the list", async () => {
    const r = await ocultar(order("POST"), params);
    expect(r.status).toBe(200);
    const w = writes.at(-1);
    expect(w?.payload).toEqual({ last_message_preview: "Message hidden in the CRM" });
    expect(w?.filtros).toContainEqual(["last_message_preview", "Image"]);
  });

  it("restore returns 'Image' to the list, never `[image]`", async () => {
    const r = await restaurar(order("DELETE"), params);
    expect(r.status).toBe(200);
    const w = writes.at(-1);
    expect(w?.payload).toEqual({ last_message_preview: "Image" });
    expect(w?.filtros).toContainEqual(["last_message_preview", "Message hidden in the CRM"]);
  });
});

describe("delete the preview that the CRM sending recorded", () => {
  it("delete image sent without caption searches for preview of `previewFrom`", async () => {
    message = {
      id: MSG, organization_id: ORG, conversation_id: CONV, channel_session_id: SESSION,
      external_id: "true_x@c.us_ABC", direction: "outbound", type: "image", status: "sent",
      body: null, sent_via: "user", sent_by_user_id: USER, sent_at: new Date().toISOString(),
      revoked_at: null,
    };
    const r = await apagar(order("DELETE"), params);
    expect(r.status).toBe(200);
    const w = writes.at(-1);
    expect(w?.payload).toEqual({ last_message_preview: "This message was deleted" });
    const recorded = previewFrom({ type: "image", media_storage_path: "org/x.jpg" });
    expect(w?.filtros).toContainEqual(["last_message_preview", recorded]);
    expect(recorded).toBe("Image");
  });
});

describe("in group, hide and restore match the recorded preview with the name of the mentioned", () => {
  const LID = "75235009282237";
  const mentions: RemetenteDeGrupo[] = [{ name: "Maria", phone: "+5531988887777", lid: LID }];
  const body = `oi @${LID}, tudo certo?`;

  const recorded = previaDaMensagem(textoComMencoesResolvidas(body, mentions), "text");

  beforeEach(() => {
    conversationIsGroup = true;
    message = {
      id: MSG, organization_id: ORG, conversation_id: CONV, direction: "inbound",
      body: body, type: "text", metadata: { [CHAVE_DAS_MENCOES]: mentions }, revoked_at: null,
    };
  });

  it("the recorded preview takes the name, not the LID", () => {
    expect(recorded).toBe("oi @Maria, tudo certo?");
  });

  it("hide searches preview with name", async () => {
    const r = await ocultar(order("POST"), params);
    expect(r.status).toBe(200);
    const w = writes.at(-1);
    expect(w?.payload).toEqual({ last_message_preview: "Message hidden in the CRM" });
    expect(w?.filtros).toContainEqual(["last_message_preview", recorded]);
  });

  it("restore returns the preview with the name, never the raw LID", async () => {
    const r = await restaurar(order("DELETE"), params);
    expect(r.status).toBe(200);
    const w = writes.at(-1);
    expect(w?.payload).toEqual({ last_message_preview: recorded });
    expect(w?.filtros).toContainEqual(["last_message_preview", "Message hidden in the CRM"]);
  });

  it("edit and delete do not reach group chat: 404 before any writing in preview", async () => {


    message = {
      id: MSG, organization_id: ORG, conversation_id: CONV, channel_session_id: SESSION,
      external_id: "true_x@g.us_ABC", direction: "outbound", type: "text", status: "sent",
      body: body, sent_via: "user", sent_by_user_id: USER, sent_at: new Date().toISOString(),
      revoked_at: null,
    };
    const r = await apagar(order("DELETE"), params);
    expect(r.status).toBe(404);
    expect(writes).toEqual([]);
  });
});
