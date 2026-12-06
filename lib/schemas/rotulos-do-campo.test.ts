import { describe, expect, it } from "vitest";

import { TYPE_LABELS, typeLabel } from "@/lib/schemas/rotulos-do-campo";
import { customFieldSchema } from "@/lib/schemas/settings";

describe("Field-type labels", () => {
  it("Map covers EVERY schema type without technical-name labels", () => {
    const ofSchema = [...customFieldSchema.shape.type.options].sort();
    expect(Object.keys(TYPE_LABELS).sort()).toEqual(ofSchema);

    for (const typeLocal of ofSchema) {
      const label = TYPE_LABELS[typeLocal];
      expect(label.trim().length, `rótulo vazio para ${typeLocal}`).toBeGreaterThan(0);
      expect(label, `${typeLocal} continua com nome técnico`).not.toBe(typeLocal);
    }
  });

  it("Every type has a distinct label so two types cannot look identical", () => {
    const labels = Object.values(TYPE_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("The function passes the SAME map key to t()", () => {
    for (const [typeLocal2, labelLocal] of Object.entries(TYPE_LABELS)) {
      const seen: string[] = [];
      const translated = typeLabel(typeLocal2 as keyof typeof TYPE_LABELS, (text) => {
        seen.push(text);
        return `es:${text}`;
      });
      expect(seen).toEqual([labelLocal]);
      expect(translated).toBe(`es:${labelLocal}`);
    }
  });
});
