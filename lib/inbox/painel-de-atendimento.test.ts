import { describe, expect, it } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";
import { ehAFila, ORDEM_DA_ESPERA } from "@/lib/inbox/comando-da-conversa";
import { conversationStatusFiltroSchema, CONVERSATION_TERMINAL_STATUSES, listConversationsQuerySchema } from "@/lib/schemas";

import { automaticoNoComando, consultasDoPainel, haQuantoTempo, montarColunas, type ConversaDoPainel } from "./painel-de-atendimento";

const now = new Date("2026-10-23T21:00:00Z");
const SP = "America/Sao_Paulo";
function conv(id: string, p: Partial<ConversaDoPainel>): ConversaDoPainel {
  return {
    id,
    status: "open",
    created_at: "2026-10-01T12:00:00Z",
    last_inbound_at: null,
    last_outbound_at: null,
    last_message_at: null,
    awaiting_since: null,
    ...p,
  };
}

const queries = (automaticOfOrg?: boolean, number = "") => consultasDoPainel({ numero: number, automaticoDaOrg: automaticOfOrg, fuso: SP, agora: now });

function parameters(url: string) {
  const u = new URL(url, "http://local");
  const r = listConversationsQuerySchema.safeParse({
    status: u.searchParams.get("status") ?? undefined,
    exclude_finished: u.searchParams.get("exclude_finished") === "true" ? true : undefined,
    comando: u.searchParams.get("comando") ?? undefined,
    closed_since: u.searchParams.get("closed_since") ?? undefined,
    limit: u.searchParams.get("limit") ?? undefined,
  });
  if (!r.success) throw new Error(JSON.stringify(r.error.flatten()));
  return r.data;
}


async function callsOnDatabase(url: string) {
  const calls: Array<{ metodo: string; args: unknown[] }> = [];
  const client = {
    from: (table: string) => {
      const proxy: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
            return (...args: unknown[]) => {
              if (table === "conversations") calls.push({ metodo: String(prop), args });
              return proxy;
            };
          },
        },
      );
      return proxy;
    },
  };
  const ctx = { organization_id: "org-1", requestId: "req-1", actor: { type: "user", id: "user-1" } };
  await listConversationsHandler(client as never, ctx as never, parameters(url));
  return calls;
}

describe("customer service dashboard", () => {
  it("customer spoke last: Waiting, oldest first", () => {
    const { aguardando: waiting, emAtendimento: inService } = montarColunas(
      [
        conv("novo", { last_inbound_at: "2026-10-23T20:50:00Z", last_outbound_at: "2026-10-23T20:00:00Z" }),
        conv("antigo", { last_inbound_at: "2026-10-23T19:00:00Z" }),
        conv("respondido", { last_inbound_at: "2026-10-23T19:30:00Z", last_outbound_at: "2026-10-23T19:31:00Z", last_message_at: "2026-10-23T19:31:00Z" }),
      ],
      SP,
      now,
    );
    expect(waiting.map((c) => c.id)).toEqual(["antigo", "novo"]);
    expect(inService.map((c) => c.id)).toEqual(["respondido"]);
  });

  it("AI reply counts as service", () => {
    const { aguardando: waiting, emAtendimento: inService } = montarColunas(
      [conv("ia", { status: "ai_handling", last_inbound_at: "2026-10-23T20:00:00Z", last_outbound_at: "2026-10-23T20:00:05Z" })],
      SP,
      now,
    );
    expect(waiting).toHaveLength(0);
    expect(inService.map((c) => c.id)).toEqual(["ia"]);
  });

  it("ownerless automated conversation already answered does not enter Waiting due to old `awaiting_since`", () => {
    const bot = conv("robo", {
      status: "open",
      comando_da_conversa: "automatico",
      awaiting_since: "2026-10-20T10:00:00Z",
      last_inbound_at: "2026-10-20T10:00:00Z",
      last_outbound_at: "2026-10-20T10:00:04Z",
    });
    const { aguardando: waiting, emAtendimento: inService } = montarColunas([bot], SP, now);
    expect(waiting).toHaveLength(0);
    expect(inService.map((c) => c.id)).toEqual(["robo"]);
  });

  it("old awaiting_since before our reply does not move the conversation to the top", () => {
    const { aguardando: waiting } = montarColunas(
      [
        conv("insistente", {
          awaiting_since: "2026-10-23T12:00:00Z",
          last_outbound_at: "2026-10-23T18:00:00Z",
          last_inbound_at: "2026-10-23T20:30:00Z",
        }),
        conv("esperando", { awaiting_since: "2026-10-23T19:00:00Z", last_inbound_at: "2026-10-23T19:10:00Z" }),
      ],
      SP,
      now,
    );
    expect(waiting.map((c) => [c.id, c.esperandoDesde])).toEqual([
      ["esperando", "2026-10-23T19:00:00Z"],
      ["insistente", "2026-10-23T20:30:00Z"],
    ]);
  });


  describe("conversation handed from AI to the team", () => {
    const inWait = { status: "open", comando_da_conversa: "aguardando", bot_silenced_until: "infinity", awaiting_since: "2026-10-23T19:59:00Z" };

    it("AI notice as the last word keeps it Waiting under Queue rules", () => {
      const { aguardando: waiting, emAtendimento: inService } = montarColunas(
        [conv("aviso", { ...inWait, last_inbound_at: "2026-10-23T19:59:00Z", last_outbound_at: "2026-10-23T20:00:04Z" })],
        SP,
        now,
      );
      expect(inService).toHaveLength(0);
      expect(waiting.map((c) => [c.id, c.esperandoDesde])).toEqual([["aviso", "2026-10-23T19:59:00Z"]]);
    });

    it("human reply without claiming stays Waiting until someone claims it", () => {
      const { aguardando: waiting } = montarColunas(
        [conv("respondida", { ...inWait, last_inbound_at: "2026-10-23T19:59:00Z", last_outbound_at: "2026-10-23T20:10:00Z" })],
        SP,
        now,
      );
      expect(waiting.map((c) => c.id)).toEqual(["respondida"]);
    });

    it("owned conversation follows who spoke last", () => {
      const { aguardando: waiting, emAtendimento: inService } = montarColunas(
        [
          conv("assumida", { status: "claimed", comando_da_conversa: "humano", bot_silenced_until: "infinity", last_inbound_at: "2026-10-23T19:59:00Z", last_outbound_at: "2026-10-23T20:10:00Z" }),
          conv("cobrando", { status: "claimed", comando_da_conversa: "humano", bot_silenced_until: "infinity", last_inbound_at: "2026-10-23T20:20:00Z", last_outbound_at: "2026-10-23T20:10:00Z" }),
        ],
        SP,
        now,
      );
      expect(waiting.map((c) => c.id)).toEqual(["cobrando"]);
      expect(inService.map((c) => c.id)).toEqual(["assumida"]);
    });

    it("without customer messages uses conversation creation", () => {
      const { aguardando: waiting } = montarColunas([conv("calada", { status: "open", comando_da_conversa: "aguardando", bot_silenced_until: "infinity" })], SP, now);
      expect(waiting.map((c) => c.esperandoDesde)).toEqual(["2026-10-01T12:00:00Z"]);
    });
  });

  describe("ownerless within 5 minutes after a manual reply", () => {
    const inWindow = {
      status: "open",
      comando_da_conversa: "aguardando",
      bot_silenced_until: "2026-10-23T21:03:00Z",
      awaiting_since: "2026-10-23T20:50:00Z",
      last_inbound_at: "2026-10-23T20:50:00Z",
      last_outbound_at: "2026-10-23T20:58:00Z",
    };

    it("stays In service because someone just replied", () => {
      const { aguardando: waiting, emAtendimento: inService } = montarColunas([conv("respondida", inWindow)], SP, now);
      expect(waiting).toHaveLength(0);
      expect(inService.map((c) => c.id)).toEqual(["respondida"]);
    });

    it("window expiring in the browser before the next query does not move the card to Waiting", () => {
      const after = new Date("2026-10-23T21:03:01Z");
      expect(montarColunas([conv("respondida", inWindow)], SP, after).aguardando).toHaveLength(0);
    });

    it("customer speaking again moves it to Waiting", () => {
      const { aguardando: waiting } = montarColunas([conv("voltou", { ...inWindow, last_inbound_at: "2026-10-23T20:59:00Z" })], SP, now);
      expect(waiting.map((c) => c.id)).toEqual(["voltou"]);
    });

    it("groups and locked contacts stay Waiting: no automation to return to", () => {
      const { aguardando: waiting } = montarColunas(
        [
          conv("grupo", { ...inWindow, is_group: true }),
          conv("travado", { ...inWindow, contacts: { force_human: true } }),
          conv("bloqueado", { ...inWindow, contacts: { is_blocked: true } }),
        ],
        SP,
        now,
      );
      expect(waiting.map((c) => c.id).sort()).toEqual(["bloqueado", "grupo", "travado"]);
    });
  });

  describe("automation icon", () => {
    it("appears in conversations served by automation", () => {
      expect(automaticoNoComando(conv("robo", { comando_da_conversa: "automatico" }), true)).toBe(true);
    });

    it("absent in closed conversations even with closing `assignee_kind='ai'`", () => {
      const closed = { ...conv("fechada", { status: "closed", comando_da_conversa: "encerrada" }), assignee_kind: "ai" };
      expect(automaticoNoComando(closed, true)).toBe(false);
    });

    it("does not claim automation without organization automation or before it is known", () => {
      const c = conv("sem", { comando_da_conversa: "automatico" });
      expect(automaticoNoComando(c, false)).toBe(false);
      expect(automaticoNoComando(c, undefined)).toBe(false);
    });
  });

  it("same conversation from both queries appears once", () => {
    const c = conv("repetida", { last_inbound_at: "2026-10-23T20:00:00Z" });
    expect(montarColunas([c, { ...c }], SP, now).aguardando).toHaveLength(1);
  });

  it("closed today enters Served; other days and archived conversations stay out", () => {
    const { atendidosHoje: servedToday } = montarColunas(
      [
        conv("hoje", { status: "closed", service_closed_at: "2026-10-23T18:00:00Z" }),
        conv("ontem", { status: "closed", service_closed_at: "2026-10-21T18:00:00Z" }),
        conv("arquivada", { status: "archived", service_closed_at: "2026-10-23T18:00:00Z" }),
      ],
      SP,
      now,
    );
    expect(servedToday.map((c) => c.id)).toEqual(["hoje"]);
  });

  it("Served uses the organization's day, not the device's", () => {
    const morning = new Date("2026-10-23T10:00:00Z");
    const c = conv("virada", { status: "closed", service_closed_at: "2026-10-23T02:30:00Z" });
    expect(montarColunas([c], "America/Sao_Paulo", morning).atendidosHoje).toHaveLength(0);
    expect(montarColunas([c], "Asia/Tokyo", morning).atendidosHoje).toHaveLength(1);
  });

  it("shows compact wait time, always rounded down", () => {
    expect(haQuantoTempo("2026-10-23T20:35:00Z", now)).toBe("25 min");
    expect(haQuantoTempo("2026-10-23T20:00:01Z", now)).toBe("59 min");
    expect(haQuantoTempo("2026-10-23T19:00:01Z", now)).toBe("1 h");
    expect(haQuantoTempo("2026-10-23T18:00:00Z", now)).toBe("3 h");
    expect(haQuantoTempo("2026-10-20T21:00:00Z", now)).toBe("3 d");
  });

  describe("query and rule cover the same set", () => {
    it("every live status from `abertas` fits a column; legacy `resolved` does not become open", () => {
      expect(parameters(queries().abertas).exclude_finished).toBe(true);
      const fetched = conversationStatusFiltroSchema.options.filter(
        (s) => !(CONVERSATION_TERMINAL_STATUSES as readonly string[]).includes(s),
      );
      expect(fetched).toContain("pending");
      for (const status of fetched) {
        const { aguardando: waiting, emAtendimento: inService } = montarColunas([conv("c", { status })], SP, now);
        expect(waiting.length + inService.length).toBe(status === "resolved" ? 0 : 1);
      }
    });

    it("queue query matches Queue tab: requests control, not `assigned_to` filter", async () => {
      const url = queries().fila;
      expect(url).not.toContain("assigned_to");
      expect(parameters(url).comando).toEqual(["aguardando", "ninguem"]);
      expect(ehAFila(parameters(url))).toBe(true);
      expect(parameters(queries(false).fila).comando).toEqual(["aguardando", "ninguem", "automatico"]);
      expect(parameters(queries(true).fila).comando).toEqual(["aguardando", "ninguem"]);
      expect(parameters(queries(true).fila).comando).not.toContain("automatico");
      expect(parameters(url).comando).not.toContain("automatico");

      const calls = await callsOnDatabase(url);
      expect(calls).toContainEqual({
        metodo: "in",
        args: ["comando_da_conversa", ["aguardando", "ninguem"]],
      });
      expect(calls).toContainEqual({ metodo: "order", args: [ORDEM_DA_ESPERA.coluna, ORDEM_DA_ESPERA.opcoes] });
      expect(calls.filter((c) => c.args[0] === "assigned_to_user_id")).toEqual([
        { metodo: "is", args: ["assigned_to_user_id", null] },
      ]);
    });

    it("`encerradas` filters in the database from organization midnight by closing time", async () => {
      const url = consultasDoPainel({ numero: "", automaticoDaOrg: true, fuso: SP, agora: new Date("2026-10-23T10:00:00Z") }).encerradas;
      const calls = await callsOnDatabase(url);
      expect(calls).toContainEqual({ metodo: "gte", args: ["service_closed_at", "2026-10-23T03:00:00.000Z"] });
      expect(calls).toContainEqual({ metodo: "eq", args: ["organization_id", "org-1"] });
    });

    it("number filter applies to all three", () => {
      for (const url of Object.values(queries(true, "b5a2f1de-6a0e-4f3a-9d57-0a1b2c3d4e5f"))) {
        expect(url).toContain("&channel_session_id=b5a2f1de-6a0e-4f3a-9d57-0a1b2c3d4e5f");
      }
    });
  });
});
