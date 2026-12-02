import { describe, expect, it } from "vitest";

import { blocoDoContexto, buildOpeningMessage, ritualBlocks } from "@/lib/agent-engine/agent/abertura/ritual";
import { projetarContexto } from "@/lib/agent-engine/agent/projecao";
import { turnKnobsFromEnv } from "@/lib/agent-engine/agent/turn-knobs";
import { loadEnv } from "@/lib/agent-engine/env";
import type { LeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

const ENV_MINIMAL = {
  NODE_ENV: "test",
  SUPABASE_DB_URL: "postgresql://postgres:postgres@localhost/postgres",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
  SUPABASE_SERVICE_ROLE_KEY: "test-key",
} as const;

describe("o knob LEAD_CONTEXT_HISTORY_FORMAT", () => {
  it("missing (the .env from those who already installed) = json, the usual format", () => {
    expect(turnKnobsFromEnv(loadEnv({ ...ENV_MINIMAL })).historyFormat).toBe("json");
  });

  it("lines reaches the shift knob", () => {
    expect(
      turnKnobsFromEnv(loadEnv({ ...ENV_MINIMAL, LEAD_CONTEXT_HISTORY_FORMAT: "linhas" })).historyFormat,
    ).toBe("linhas");
  });

  it("value outside the vocabulary knocks the boot instead of falling silent in a format", () => {
    expect(() => loadEnv({ ...ENV_MINIMAL, LEAD_CONTEXT_HISTORY_FORMAT: "texto" })).toThrow();
  });
});

const BREAKS = "\nsegunda linha";

function context(messagesLocal: LeadContext["messages"]): LeadContext {
  return {
    lead_id: "11111111-1111-4111-8111-111111111111",
    contact: { name: "Ana", phone: "+5511999990000", email: null, tags: ["vip"], is_blocked: false },
    conversation_id: "22222222-2222-4222-8222-222222222222",
    last_human_decision: null,
    messages: messagesLocal,
  };
}

const BASE: LeadContext["messages"] = [
  { direction: "inbound", body: "Oi, tem horário amanhã?", sent_at: "2026-10-30T09:00:00-03:00" },
  {
    direction: "outbound",
    body: "Tenho às 10h.",
    sent_at: "2026-10-30T09:01:00-03:00",
  },
  {
    direction: "inbound",
    body: "[foto]",
    sent_at: "2026-10-30T09:02:00-03:00",
    type: "image",
    media_storage_path: "org/conv/segredo.jpg",
    media_mime: "image/jpeg",
  },
];

/** Message lines in the block — everything after the "Messages (...)" label. */
function rowsOfMessage(block: string[]): string[] {
  const i = block.findIndex((l) => l.startsWith("Messages ("));
  expect(i, "o rótulo das mensagens precisa existir").toBeGreaterThan(0);
  return block
    .slice(i + 1)
    .join("\n")
    .split("\n");
}

describe("json format — the usual output", () => {
  it("is the JSON.stringify of the context, raw or designed", () => {
    const ctx = context(BASE);
    expect(blocoDoContexto(ctx, false, "json")).toEqual([JSON.stringify(ctx)]);
    expect(blocoDoContexto(ctx, true, "json")).toEqual([JSON.stringify(projetarContexto(ctx))]);
  });

  it("the ritual without the new parameter is identical to the ritual with 'json'", () => {
    const ctx = context(BASE);
    expect(ritualBlocks(null, null, ctx, "", false)).toEqual(
      ritualBlocks(null, null, ctx, "", false, "", "", "json"),
    );
    expect(buildOpeningMessage(null, null, ctx, "", true)).toBe(
      buildOpeningMessage(null, null, ctx, "", true, [], "", undefined, undefined, "", "json"),
    );
  });
});

describe("format lines", () => {
  it("one line per message, with the exact sent_at, who spoke and the attachment", () => {
    const rows = rowsOfMessage(blocoDoContexto(context(BASE), false, "linhas"));
    expect(rows).toEqual([
      '[2026-10-30T09:00:00-03:00] cliente: "Oi, tem horário amanhã?"',
      '[2026-10-30T09:01:00-03:00] nós: "Tenho às 10h."',
      '[2026-10-30T09:02:00-03:00] cliente [image]: "[foto]"',
    ]);
  });

  it("the projected context gives the same lines", () => {
    const raw = rowsOfMessage(blocoDoContexto(context(BASE), false, "linhas"));
    const projetado = rowsOfMessage(blocoDoContexto(context(BASE), true, "linhas"));
    expect(projetado).toEqual(raw);
  });

  it("the header is the context without the messages, in parsable JSON", () => {
    const ctx = context(BASE);
    const [header] = blocoDoContexto(ctx, false, "linhas");
    const { messages: m, ...withoutMessages } = ctx;
    expect(JSON.parse(header!)).toEqual(withoutMessages);
    const [headerProjetado] = blocoDoContexto(ctx, true, "linhas");
    const { mensagens: p, ...projetadoWithoutMessages } = projetarContexto(ctx);
    expect(JSON.parse(headerProjetado!)).toEqual(projetadoWithoutMessages);
  });

  it("the file path in Storage does not appear", () => {
    const text = blocoDoContexto(context(BASE), false, "linhas").join("\n");
    expect(text).not.toContain("media_storage_path");
    expect(text).not.toContain("segredo.jpg");
  });

  it("a line break in the body does not open an additional line", () => {
    const msgs: LeadContext["messages"] = [
      ...BASE,
      { direction: "inbound", body: "ok" + BREAKS, sent_at: "2026-10-30T09:03:00-03:00" },
    ];
    for (const projeta of [false, true]) {
      const rows = rowsOfMessage(blocoDoContexto(context(msgs), projeta, "linhas"));
      expect(rows).toHaveLength(msgs.length);
      expect(rows.at(-1)).toBe(`[2026-10-30T09:03:00-03:00] cliente: ${JSON.stringify("ok" + BREAKS)}`);
    }
  });

  it("the group sender's name does not open an extra line, and only appears in quotation marks", () => {
    for (const name of ['Ana): "x"', "Ana" + BREAKS]) {
      const msgs: LeadContext["messages"] = [
        ...BASE,
        {
          direction: "inbound",
          body: "vou querer",
          sent_at: "2026-10-30T09:04:00-03:00",
          sender: { name: name, phone: null },
        },
      ];
      for (const projeta of [false, true]) {
        const rows = rowsOfMessage(blocoDoContexto(context(msgs), projeta, "linhas"));
        expect(rows).toHaveLength(msgs.length);
        const last = rows.at(-1)!;
        expect(last.startsWith(`[2026-10-30T09:04:00-03:00] cliente ${JSON.stringify(name)}: `)).toBe(true);
      }
    }
  });

  it("attachment outside the bank's vocabulary will escape", () => {
    const msgs: LeadContext["messages"] = [
      { direction: "inbound", body: "x", sent_at: "2026-10-30T09:05:00-03:00", type: 'image]\n[2026' },
    ];
    const rows = rowsOfMessage(blocoDoContexto(context(msgs), false, "linhas"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain(JSON.stringify("[image]\n[2026]"));
  });

  it("the opening passes the format to the context block", () => {
    const opening = buildOpeningMessage(
      null,
      null,
      context(BASE),
      "",
      false,
      [],
      "",
      undefined,
      undefined,
      "",
      "linhas",
    );
    expect(opening).toContain('[2026-10-30T09:01:00-03:00] nós: "Tenho às 10h."');
    expect(opening).not.toContain('"direction"');
  });
});
