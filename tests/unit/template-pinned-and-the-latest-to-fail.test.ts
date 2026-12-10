import { describe, expect, it } from "vitest";

import {
  __test_fitToBudget,
  historyWithPinnedTemplate,
} from "@/lib/agent-engine/edge/crm/get-lead-context";

const base = {
  lead_id: "l1",
  contact: { name: "x", phone: null, email: null, tags: [], is_blocked: false },
  conversation_id: "c1",
  last_human_decision: null,
};
const row = (id: string, body: string, minute: number, extra: { type?: string; fixado?: boolean } = {}) => ({
  id,
  direction: (extra.type === "template" ? "outbound" : "inbound") as "inbound" | "outbound",
  type: extra.type ?? "text",
  body,
  media_url: null,
  media_storage_path: null,
  media_mime: null,
  media_derived_text: null,
  sent_at: new Date(Date.UTC(2026, 9, 21, 12, minute)),
  metadata: null,
  ...(extra.fixado ? { fixado: true } : {}),
});

describe("historyWithPinnedTemplate", () => {
  it("outside the window: enter, in chronological order", () => {
    const ofMoreNew = [row("m2", "sim", 2), row("m1", "oi", 1), row("t", "OFERTA", 0, { type: "template", fixado: true })];
    expect(historyWithPinnedTemplate(ofMoreNew).map((l) => l.body)).toEqual(["OFERTA", "oi", "sim"]);
  });

  it("already in the window: the pinned copy exits and nothing is repeated", () => {
    const ofMoreNew = [
      row("m2", "sim", 2),
      row("t", "OFERTA", 1, { type: "template" }),
      row("t", "OFERTA", 1, { type: "template", fixado: true }),
    ];
    expect(historyWithPinnedTemplate(ofMoreNew).map((l) => l.body)).toEqual(["OFERTA", "sim"]);
  });
});

describe("fitToBudget — the pinned model is the last to fall", () => {
  const long = "x".repeat(400);
  const history = [
    row("t", "OFERTA_COM_DESCONTO", 0, { type: "template", fixado: true }),
    row("m1", `ANTIGA ${long}`, 1),
    row("m2", `MEIO ${long}`, 2),
    row("m3", "sim, quero", 3),
  ];

  it("with a tight budget, the old ones fall and the offer becomes", () => {
    const ctx = __test_fitToBudget(base, history, 260, "America/Sao_Paulo");
    const corpos = ctx.messages.map((m) => m.body);
    expect(corpos[0]).toBe("OFERTA_COM_DESCONTO");
    expect(corpos.at(-1)).toBe("sim, quero");
    expect(corpos.some((c) => c.startsWith("ANTIGA"))).toBe(false);
  });

  it("control: without the mark, the same line would be the first to fall", () => {
    const withoutBrand = history.map(({ fixado: f, ...l }) => l);
    const ctx = __test_fitToBudget(base, withoutBrand, 260, "America/Sao_Paulo");
    expect(ctx.messages.map((m) => m.body)).not.toContain("OFERTA_COM_DESCONTO");
  });
});
