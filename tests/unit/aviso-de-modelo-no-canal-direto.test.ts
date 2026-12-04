import { createHmac } from "node:crypto";

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const STATE = vi.hoisted(() => ({ banco: null as unknown }));

const SESSION = { id: "sess-direto", organizationId: "org-1", wabaId: "WABA" };
const SECRET = "segredo_do_app";

vi.mock("@/lib/channels/meta/session", () => ({
  metaSessionByWebhookToken: vi.fn(async () => SESSION),
}));
vi.mock("@/lib/channels/meta/app", () => ({
  appDaMeta: vi.fn(async () => ({ appSecret: SECRET, verifyToken: "v" })),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => STATE.banco,
}));

import { POST } from "@/app/api/v1/webhooks/meta/[token]/route";
import {
  avisarStatusDoModelo,
  avisoDoStatusDoModelo,
  desfechoDoAviso,
  motivoLegivel,
} from "@/lib/channels/meta/aviso-do-modelo";

interface RowOfNotice {
  organization_id: string;
  kind: string;
  severity: string;
  title: string;
  body: string | null;
  ref_kind: string | null;
  ref_id: string | null;
  status: string;
}

function databaseFalse(options: { falharInsert?: boolean } = {}) {
  const notices: RowOfNotice[] = [];
  const patches: { patch: Record<string, unknown>; filtros: [string, unknown][] }[] = [];
  let lastErrorOfInsert: { message: string } | null = null;

  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let patch: Record<string, unknown> | null = null;
    let inserindo: RowOfNotice | null = null;

    const q: Record<string, unknown> = {};
    Object.assign(q, {
      select: () => q,
      update: (p: Record<string, unknown>) => {
        patch = p;
        return q;
      },
      insert: (p: RowOfNotice) => {
        inserindo = p;
        return q;
      },
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return q;
      },
      limit: () => q,
      maybeSingle: async () => {
        if (table !== "agent_inbox_items") return { data: null, error: null };
        const find = notices.find((a) =>
          filters.every(([column, value]) => (a as unknown as Record<string, unknown>)[column] === value),
        );
        return { data: find ? { id: "item-1" } : null, error: null };
      },
      then: (ok: (r: unknown) => unknown) => {
        if (table === "meta_templates") {
          if (patch) patches.push({ patch, filtros: filters });
          return ok({ data: [{ id: "modelo-1" }], error: null });
        }
        if (inserindo) {
          if (options.falharInsert) {
            lastErrorOfInsert = { message: "violates check constraint" };
            return ok({ data: null, error: lastErrorOfInsert });
          }
          notices.push({ ...inserindo, status: "open" });
          return ok({ data: [{ id: "item-1" }], error: null });
        }
        return ok({ data: [], error: null });
      },
    });
    return q;
  };

  return { admin: { from } as never, avisos: notices, patches };
}

interface Envelope {
  evento: string;
  nome?: string;
  idioma?: string;
  motivo?: string | null;
  waba?: string;
}

function bodyOfTemplate(e: Envelope): string {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: e.waba ?? SESSION.wabaId,
        changes: [
          {
            field: "message_template_status_update",
            value: {
              event: e.evento,
              message_template_name: e.nome ?? "boas_vindas",
              message_template_language: e.idioma ?? "pt_BR",
              ...(e.motivo ? { reason: e.motivo } : {}),
            },
          },
        ],
      },
    ],
  });
}

function order(body: string): NextRequest {
  const signature = createHmac("sha256", SECRET).update(body, "utf8").digest("hex");
  return new NextRequest("http://localhost/api/v1/webhooks/meta/token-do-teste", {
    method: "POST",
    body: body,
    headers: { "x-hub-signature-256": `sha256=${signature}` },
  });
}

const context = { params: Promise.resolve({ token: "token-do-teste" }) };

async function deliver(body: string) {
  const r = await POST(order(body), context as never);
  return { status: r.status, body: (await r.json()) as { received: number; outcomes: string[] } };
}

beforeEach(() => {
  STATE.banco = databaseFalse();
});

describe("the text of the warning", () => {
  it("approved is INFO and says the model and language — the Center does not speak in Meta code", () => {
    const a = avisoDoStatusDoModelo({
      templateName: "boas_vindas",
      templateLanguage: "pt_BR",
      event: "APPROVED",
      reason: null,
    });
    expect(a).toMatchObject({ kind: "channel_template_review_direct", severity: "info" });
    expect(a?.title).toContain("boas_vindas");
    expect(a?.title).toContain("pt_BR");
    expect(a?.title).toContain("aprovado");
    expect(a?.body).toContain("Check it in Connections › Templates.");
  });

  it("failed is CRITICAL — the campaign that depended on it does not come to fruition", () => {
    const a = avisoDoStatusDoModelo({
      templateName: "promo",
      templateLanguage: "pt_BR",
      event: "REJECTED",
      reason: "PROMOTIONAL",
    });
    expect(a?.severity).toBe("critical");
    expect(a?.title).toContain("rejeitado");
  });

  it("the reason arrives in Portuguese and NEVER the raw text of the Meta", () => {
    const a = avisoDoStatusDoModelo({
      templateName: "promo",
      templateLanguage: "pt_BR",
      event: "REJECTED",
      reason: "PROMOTIONAL",
    });
    expect(a?.body).toContain("The text looks like a promotion, and the chosen category doesn't allow promotional content.");
    expect(a?.body).not.toContain("PROMOTIONAL");
  });

  it("unknown reason (or phrase in English) becomes 'did not detail' — never leaks", () => {
    for (const reason of ["Content violated our policy", "ALGO_QUE_A_META_INVENTOU"]) {
      const a = avisoDoStatusDoModelo({
        templateName: "promo",
        templateLanguage: "pt_BR",
        event: "REJECTED",
        reason,
      });
      expect(a?.body).toContain("Meta didn't detail the reason.");
      expect(a?.body).not.toContain(reason);
    }
    expect(motivoLegivel("NONE")).toBeNull();
  });

  it("paused asks for attention (warn) and deactivated is critical", () => {
    const paused = avisoDoStatusDoModelo({
      templateName: "x",
      templateLanguage: "pt_BR",
      event: "PAUSED",
      reason: null,
    });
    const desativado = avisoDoStatusDoModelo({
      templateName: "x",
      templateLanguage: "pt_BR",
      event: "DISABLED",
      reason: null,
    });
    expect(paused?.severity).toBe("warn");
    expect(desativado?.severity).toBe("critical");
  });

  it("event that Meta invents later DOES NOT become a warning — and does not explode", () => {

    expect(
      avisoDoStatusDoModelo({
        templateName: "x",
        templateLanguage: "pt_BR",
        event: "ARCHIVED_BY_SOMETHING_NEW",
        reason: null,
      }),
    ).toBeNull();
  });

  it("outcomes distinguish 'mirror ok, warning no' from 'mirror not updated'", () => {
    expect(desfechoDoAviso("aviso")).toBe("modelo:aviso");
    expect(desfechoDoAviso("aviso_repetido")).toBe("modelo:aviso_repetido");
    expect(desfechoDoAviso("aviso_falhou")).toBe("modelo:aviso_falhou");
    expect(desfechoDoAviso("sem_aviso")).toBe("modelo");
  });
});

describe("the notice in the Central, through the webhook of the official direct channel", () => {
  it("APPROVED updates the mirror AND opens a notice with the model name and the right connection", async () => {
    const database = databaseFalse();
    STATE.banco = database.admin;

    const r = await deliver(bodyOfTemplate({ evento: "APPROVED" }));

    expect(r.status).toBe(200);
    expect(r.body.outcomes).toEqual(["modelo:aviso"]);

    expect(database.patches[0]?.patch).toMatchObject({ status: "APPROVED" });
    expect(database.patches[0]?.filtros).toEqual(
      expect.arrayContaining([
        ["organization_id", "org-1"],
        ["waba_id", "WABA"],
        ["name", "boas_vindas"],
        ["language", "pt_BR"],
      ]),
    );

    expect(database.avisos).toHaveLength(1);
    expect(database.avisos[0]).toMatchObject({
      organization_id: "org-1",
      kind: "channel_template_review_direct",
      severity: "info",


      ref_kind: "channel_session",
      ref_id: "sess-direto",
    });
    expect(database.avisos[0]?.title).toContain("boas_vindas");
  });

  it("REJECTED takes the legible motif to the body and keeps the raw one only in the mirror", async () => {
    const database = databaseFalse();
    STATE.banco = database.admin;

    await deliver(bodyOfTemplate({ evento: "REJECTED", motivo: "INCORRECT_CATEGORY" }));

    expect(database.patches[0]?.patch).toMatchObject({
      status: "REJECTED",
      rejected_reason: "INCORRECT_CATEGORY",
    });
    const body = database.avisos[0]?.body ?? "";
    expect(body).toContain("The template's category doesn't match the text's content.");
    expect(body).not.toContain("INCORRECT_CATEGORY");
    expect(database.avisos[0]?.severity).toBe("critical");
  });

  it("two deliveries of the SAME event ⇒ ONE warning (the Meta re-delivery)", async () => {
    const database = databaseFalse();
    STATE.banco = database.admin;
    const body = bodyOfTemplate({ evento: "PAUSED" });

    const first = await deliver(body);
    const second = await deliver(body);

    expect(first.body.outcomes).toEqual(["modelo:aviso"]);
    expect(second.body.outcomes).toEqual(["modelo:aviso_repetido"]);
    expect(database.avisos).toHaveLength(1);
  });

  it("event from ANOTHER connection from the same organization does not open any warning", async () => {
    const database = databaseFalse();
    STATE.banco = database.admin;



    const r = await deliver(bodyOfTemplate({ evento: "REJECTED", waba: "OUTRA_WABA" }));

    expect(r.status).toBe(200);
    expect(r.body.outcomes).toEqual([]);
    expect(database.avisos).toHaveLength(0);
    expect(database.patches).toHaveLength(0);
  });

  it("unknown event: 2xx, NO warning, parser outcome preserved", async () => {
    const database = databaseFalse();
    STATE.banco = database.admin;

    const r = await deliver(bodyOfTemplate({ evento: "QUALQUER_COISA_NOVA" }));

    expect(r.status).toBe(200);
    expect(r.body).toEqual({ received: 1, outcomes: ["modelo"] });
    expect(database.avisos).toHaveLength(0);
  });

  it("failure to write warning DOES NOT drop mirror or return 5xx — re-delivery in loop is self-DDoS", async () => {
    const database = databaseFalse({ falharInsert: true });
    STATE.banco = database.admin;

    const r = await deliver(bodyOfTemplate({ evento: "APPROVED" }));

    expect(r.status).toBe(200);
    expect(r.body.outcomes).toEqual(["modelo:aviso_falhou"]);


    expect(database.patches[0]?.patch).toMatchObject({ status: "APPROVED" });
    expect(database.avisos).toHaveLength(0);
  });

  it("the warning only opens AFTER the mirror — a mirror that fails does not tell you to open an empty screen", async () => {
    const refusal = {
      from: (table: string) => {
        const q: Record<string, unknown> = {};
        Object.assign(q, {
          update: () => q,
          select: () => q,
          insert: () => q,
          eq: () => q,
          limit: () => q,
          maybeSingle: async () => ({ data: null, error: null }),
          then: (ok: (r: unknown) => unknown) =>
            ok(table === "meta_templates" ? { data: null, error: { message: "no row" } } : { data: [], error: null }),
        });
        return q;
      },
    };
    STATE.banco = refusal;

    const r = await deliver(bodyOfTemplate({ evento: "APPROVED" }));

    expect(r.status).toBe(200);
    expect(r.body.outcomes).toEqual(["modelo_nao_atualizado"]);
  });

  it("update that doesn't match ANY line returns without error — and also doesn't open a warning", async () => {
    const notices: unknown[] = [];
    const withoutRow = {
      from: (table: string) => {
        const q: Record<string, unknown> = {};
        Object.assign(q, {
          update: () => q,
          select: () => q,
          insert: (p: unknown) => {
            if (table === "agent_inbox_items") notices.push(p);
            return q;
          },
          eq: () => q,
          limit: () => q,
          maybeSingle: async () => ({ data: null, error: null }),
          then: (ok: (r: unknown) => unknown) => ok({ data: [], error: null }),
        });
        return q;
      },
    };
    STATE.banco = withoutRow;

    const r = await deliver(bodyOfTemplate({ evento: "REJECTED", motivo: "INCORRECT_CATEGORY" }));

    expect(r.status).toBe(200);
    expect(r.body.outcomes).toEqual(["modelo_nao_atualizado"]);
    expect(notices).toHaveLength(0);
  });
});

describe("direct recording of the warning", () => {
  it("never launches — the caller is a webhook, and the exception here would become 5xx", async () => {
    const explode = {
      from: () => {
        throw new Error("banco fora do ar");
      },
    } as never;

    await expect(
      avisarStatusDoModelo(explode, { organizationId: "org-1", channelSessionId: "sess-direto" }, {
        templateName: "boas_vindas",
        templateLanguage: "pt_BR",
        event: "APPROVED",
        reason: null,
      }),
    ).resolves.toBe("aviso_falhou");
  });

  it("event with no known outcome does not touch the bank", async () => {
    const database = databaseFalse();
    await expect(
      avisarStatusDoModelo(database.admin, { organizationId: "org-1", channelSessionId: "sess-direto" }, {
        templateName: "x",
        templateLanguage: "pt_BR",
        event: "DESCONHECIDO",
        reason: null,
      }),
    ).resolves.toBe("sem_aviso");
    expect(database.avisos).toHaveLength(0);
  });
});
