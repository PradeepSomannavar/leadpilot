import { describe, expect, it } from "vitest";

import { ROTULOS_DO_TIPO, rotuloDoTipo } from "@/lib/schemas/rotulos-do-campo";
import { customFieldSchema } from "@/lib/schemas/settings";

describe("Field-type labels", () => {
  it("Map covers EVERY schema type without technical-name labels", () => {
    const ofSchema = [...customFieldSchema.shape.type.options].sort();
    expect(Object.keys(ROTULOS_DO_TIPO).sort()).toEqual(ofSchema);

    for (const typeLocal of ofSchema) {
      const label = ROTULOS_DO_TIPO[typeLocal];
      expect(label.trim().length, `rótulo vazio para ${typeLocal}`).toBeGreaterThan(0);
      expect(label, `${typeLocal} continua com nome técnico`).not.toBe(typeLocal);
    }
  });

  it("Every type has a distinct label so two types cannot look identical", () => {
    const labels = Object.values(ROTULOS_DO_TIPO);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("The function passes the SAME map key to t()", () => {
    for (const [typeLocal2, labelLocal] of Object.entries(ROTULOS_DO_TIPO)) {
      const seen: string[] = [];
      const translated = rotuloDoTipo(typeLocal2 as keyof typeof ROTULOS_DO_TIPO, (text) => {
        seen.push(text);
        return `es:${text}`;
      });
      expect(seen).toEqual([labelLocal]);
      expect(translated).toBe(`es:${labelLocal}`);
    }
  });
});
