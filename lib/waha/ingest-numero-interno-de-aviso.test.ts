import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { dispatchWahaEvent, type WahaEnvelope, type WahaPayload } from "@/lib/waha/ingest";
import { limparCacheDoNumeroInterno } from "@/lib/escalacao/numero-interno-de-aviso";

const ORG = "org-1";
const SESSION = "sessao-1";
const NUMBER_OF_NOTICE = "+5519999999999";

interface Double {
  admin: unknown;
  rpcs: Array<{ fn: string; args: Record<string, unknown> }>;
  inserts: Array<{ tabela: string; linha: Record<string, unknown> }>;
}

function databaseOfLie(
  config: { telefone_destino: string | null; destino_jid: string | null } | null,
): Double {
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const inserts: Array<{ tabela: string; linha: Record<string, unknown> }> = [];

  const queryEmpty = () => {
    const q: Record<string, unknown> = {
      eq: () => q,
      in: () => q,
      is: () => q,
      neq: () => q,
      gte: () => q,
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve(ok({ data: [], error: null })),
    };
    return q;
  };

  const admin = {
    from(table: string) {
      if (table === "config_aviso_de_caso") {
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: config, error: null }) }),
          }),
        };
      }
      if (table === "config_aviso_de_agendamento") {
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
          }),
        };
      }
      return {
        select: () => queryEmpty(),
        insert: (row: Record<string, unknown>) => {
          inserts.push({ tabela: table, linha: row });
          return { select: () => ({ maybeSingle: async () => ({ data: { id: "x" }, error: null }) }) };
        },
        update: () => {
          const chainable: { error: null; eq: () => typeof chainable; in: () => typeof chainable } = {
            error: null,
            eq: () => chainable,
            in: () => chainable,
          };
          return chainable;
        },
      };
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args });
      if (fn === "fn_upsert_wa_contact") return { data: "contato-1", error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: "conversa-1", error: null };
      return { data: null, error: null };
    },
  };

  return { admin, rpcs, inserts };
}

function envelope(payload: WahaPayload): WahaEnvelope {
  return { event: "message.any", session: "default", payload };
}

const sessionLocal = { id: SESSION, organization_id: ORG };

function contacts(rpcs: Double["rpcs"]) {
  return rpcs.filter((c) => c.fn === "fn_upsert_wa_contact");
}
function conversations(rpcs: Double["rpcs"]) {
  return rpcs.filter((c) => c.fn === "fn_upsert_wa_conversation");
}

const ECHO_IN_MODE_PRIVACY: WahaPayload = {
  id: "true_250302204792918@lid_3EB0AABBCC",
  fromMe: true,
  body: "Caso #123 aberto — acompanhe pelo painel: https://app.exemplo.com/app/ai/cases/123",
  timestamp: 1_760_000_000,
  _data: { key: { remoteJidAlt: "5519999999999@s.whatsapp.net" } },
};

const ECHO_WITH_PHONE: WahaPayload = {
  id: "true_5519999999999@c.us_3EB0AABBCC",
  to: "5519999999999@c.us",
  fromMe: true,
  body: "Caso #123 aberto — acompanhe pelo painel: https://app.exemplo.com/app/ai/cases/123",
  timestamp: 1_760_000_000,
};

describe("Case-notice echo to internal notification number (fromMe)", () => {
  it("⭐ Privacy-mode @lid creates neither contact nor conversation", async () => {
    limparCacheDoNumeroInterno();
    const { admin, rpcs, inserts } = databaseOfLie({
      telefone_destino: NUMBER_OF_NOTICE,
      destino_jid: null,
    });

    await dispatchWahaEvent(admin as never, sessionLocal as never, envelope(ECHO_IN_MODE_PRIVACY), "req-1");

    expect(
      contacts(rpcs),
      "o aviso do sistema virou um CONTATO — é o número do plantão, não um cliente",
    ).toHaveLength(0);
    expect(
      conversations(rpcs),
      "o aviso do sistema virou uma CONVERSA — e é o INSERT da conversa que pede rodízio pelo banco",
    ).toHaveLength(0);
    expect(
      inserts.filter((i) => i.tabela === "messages"),
      "o aviso não é mensagem do atendimento: não entra na timeline de ninguém",
    ).toHaveLength(0);
  });

  it("Discard leaves a counter trace because silent screens look broken", async () => {
    limparCacheDoNumeroInterno();
    const { admin, rpcs } = databaseOfLie({
      telefone_destino: NUMBER_OF_NOTICE,
      destino_jid: null,
    });

    await dispatchWahaEvent(admin as never, sessionLocal as never, envelope(ECHO_IN_MODE_PRIVACY), "req-1");

    expect(rpcs.some((c) => c.fn === "fn_contar_mensagem_ignorada")).toBe(true);
  });

  it("Plain @c.us phones remain excluded by the existing guard", async () => {
    limparCacheDoNumeroInterno();
    const { admin, rpcs } = databaseOfLie({
      telefone_destino: NUMBER_OF_NOTICE,
      destino_jid: null,
    });

    await dispatchWahaEvent(admin as never, sessionLocal as never, envelope(ECHO_WITH_PHONE), "req-1");

    expect(contacts(rpcs)).toHaveLength(0);
    expect(conversations(rpcs)).toHaveLength(0);
  });

  it("CONTROL: without notice configuration, the SAME echo creates contact and conversation", async () => {
    limparCacheDoNumeroInterno();
    const { admin, rpcs } = databaseOfLie(null);

    await dispatchWahaEvent(admin as never, sessionLocal as never, envelope(ECHO_IN_MODE_PRIVACY), "req-1");

    expect(contacts(rpcs)).toHaveLength(1);
    expect(conversations(rpcs)).toHaveLength(1);
  });
});
