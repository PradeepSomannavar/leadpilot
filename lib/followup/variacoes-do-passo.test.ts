import { describe, expect, it } from "vitest";

import { enviosJaFeitos, redacaoDaVez, redacoesDoPasso } from "./variacoes-do-passo";

describe("#4429 — message-step variations", () => {
  describe("redacoesDoPasso", () => {
    it("single-text steps return body only", () => {
      expect(redacoesDoPasso({ body: "Oi" })).toEqual(["Oi"]);
    });

    it("body is FIRST wording; variations follow in order", () => {
      expect(redacoesDoPasso({ body: "A", variacoes: ["B", "C"] })).toEqual(["A", "B", "C"]);
    });

    it("empty/whitespace lists create no variations", () => {
      expect(redacoesDoPasso({ body: "A", variacoes: [] })).toEqual(["A"]);
      expect(redacoesDoPasso({ body: "A", variacoes: ["   ", ""] })).toEqual(["A"]);
    });

    it("trims outer whitespace from sent text", () => {
      expect(redacoesDoPasso({ body: "A", variacoes: ["  B  "] })).toEqual(["A", "B"]);
    });
  });

  describe("redacaoDaVez", () => {
    const WORDINGS = ["primeira", "segunda", "terceira"];

    it("⭐ consecutive sends never repeat prior wording", () => {
      for (let sent = 0; sent < 12; sent++) {
        expect(redacaoDaVez(WORDINGS, "contato-1", sent)).not.toBe(
          redacaoDaVez(WORDINGS, "contato-1", sent + 1),
        );
      }
    });

    it("⭐ rotation traverses ALL wordings, not alternating pairs", () => {
      const seen = new Set([0, 1, 2].map((sentLocal) => redacaoDaVez(WORDINGS, "contato-1", sentLocal)));
      expect(seen).toEqual(new Set(WORDINGS));
    });

    it("SAME state yields same wording without clocks or randomness", () => {
      expect(redacaoDaVez(WORDINGS, "contato-1", 4)).toBe(redacaoDaVez(WORDINGS, "contato-1", 4));
    });

    it("different contacts do not all start with first wording", () => {
      const split = new Set(Array.from({ length: 24 }, (_, i) => redacaoDaVez(WORDINGS, `contato-${i}`, 0)));
      expect(split.size).toBe(WORDINGS.length);
    });

    it("single wording always returns body regardless of history", () => {
      expect(redacaoDaVez(["única"], "contato-1", 0)).toBe("única");
      expect(redacaoDaVez(["única"], "contato-1", 97)).toBe("única");
    });

    it("negative/invalid history never overflows indices", () => {
      expect(WORDINGS).toContain(redacaoDaVez(WORDINGS, "contato-1", -3));
      expect(WORDINGS).toContain(redacaoDaVez(WORDINGS, "contato-1", Number.NaN));
    });
  });

  describe("enviosJaFeitos", () => {
    it("counts action_sent only, not rechecks/deferrals/skips", () => {
      const events = [
        { event_type: "action_sent" },
        { event_type: "turn_enqueued" },
        { event_type: "action_deferred" },
        { event_type: "turn_skipped" },
        { event_type: "action_sent" },
        { event_type: null },
      ];
      expect(enviosJaFeitos(events)).toBe(2);
    });

    it("enrollments without sends count zero", () => {
      expect(enviosJaFeitos([])).toBe(0);
    });
  });
});
