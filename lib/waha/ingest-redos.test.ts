import { describe, expect, it } from "vitest";

import { parseChatId } from "@/lib/waha/ingest";

describe("parseChatId is not polynomial ReDoS", () => {
  it("Not quadratic: huge chatId with many @ characters resolves linearly", () => {
    const chatId = "@".repeat(64_000) + "\n" + "@lid";

    const t0 = performance.now();
    const r = parseChatId(chatId);
    const ms = performance.now() - t0;

    expect(r.kind).toBe("lid");

    expect(ms).toBeLessThan(1000);
  });

  it("Preserves old suffix trimming and rejects invalid phones", () => {
    const cases: Array<[string, string, string | null]> = [
      ["5511999999999@c.us", "phone", "+5511999999999"],
      ["+5511999999999@c.us", "phone", "+5511999999999"],
      ["5511999999999@s.whatsapp.net", "phone", "+5511999999999"],
      ["250302204792918@lid", "lid", "250302204792918"],
      ["120363000000000000@g.us", "group", null],
      ["", "unknown", null],
      ["11111111111@newsletter", "unknown", null],
      ["@lid", "lid", ""],
      ["@@@@lid", "lid", ""],
      ["a@b@c@lid", "lid", "a"],
      ["5511@999@c.us", "unknown", null],
      ["++5511@c.us", "unknown", null],
      ["+@c.us", "unknown", null],
      ["@@@\n@lid", "lid", "@@@\n"],
      ["a@b\nc@lid", "lid", "a@b\nc"],
      ["@@\r@lid", "lid", "@@\r"],
      ["abc\n@c.us", "unknown", null],
      ["@a\u2028@lid", "lid", "@a\u2028"],
      ["@x\u2029@lid", "lid", "@x\u2029"],
    ];

    for (const [entry, kind, value] of cases) {
      const r = parseChatId(entry);
      expect(r.kind, `kind de ${JSON.stringify(entry)}`).toBe(kind);
      if (kind === "lid") expect(r.lid, `lid de ${JSON.stringify(entry)}`).toBe(value);
      if (kind === "phone") expect(r.phone, `phone de ${JSON.stringify(entry)}`).toBe(value);
    }
  });
});
