import { describe, expect, it } from "vitest";
import { z } from "zod";

import { allTools } from "@/lib/mcp/tools";
import { isPlaceholderUuid, sanitizePlaceholderUuids } from "@/lib/mcp/uuid-de-aterro";


const NIL = "00000000-0000-0000-0000-000000000000";
const MAX = "ffffffff-ffff-ffff-ffff-ffffffffffff";

const NIL_MASKED = "00000000-0000-4000-8000-000000000000";

const GOOD = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

type Shape = Record<string, z.ZodTypeAny>;


function isFieldUuid(s: z.ZodTypeAny): boolean {
  return (
    s.safeParse(GOOD).success &&
    !s.safeParse("nao-e-uuid").success &&
    !s.safeParse("zzzzzzzz-zzzz-4zzz-8zzz-zzzzzzzzzzzz").success
  );
}


function acceptAbsence(s: z.ZodTypeAny): { sim: boolean; valor: unknown } {
  const r = s.safeParse(undefined);
  return { sim: r.success, valor: r.success ? r.data : undefined };
}

interface FieldUuid {
  tool: string;
  campo: string;
  schema: z.ZodTypeAny;
}

function fieldsOfUuid(): { opcionais: FieldUuid[]; obrigatorios: FieldUuid[] } {
  const optional: FieldUuid[] = [];
  const mandatory: FieldUuid[] = [];
  for (const t of allTools) {
    for (const [field, schema] of Object.entries((t.inputSchema ?? {}) as Shape)) {
      if (typeof schema?.safeParse !== "function") continue;
      if (!isFieldUuid(schema)) continue;
      (acceptAbsence(schema).sim ? optional : mandatory).push({ tool: t.name, campo: field, schema });
    }
  }
  return { opcionais: optional, obrigatorios: mandatory };
}

describe("the uuid that the model invents does not become a filter", () => {
  it("the scan FINDS fields — an empty list would pass for emptiness", () => {
    const { opcionais: optional, obrigatorios: mandatory } = fieldsOfUuid();
    expect(optional.length).toBeGreaterThanOrEqual(20);
    expect(mandatory.length).toBeGreaterThanOrEqual(10);
  });

  it("ALL optional uuid field collapses sentinel to absence", () => {
    const vazam: string[] = [];
    for (const { tool, campo: field, schema } of fieldsOfUuid().opcionais) {
      const ausente = acceptAbsence(schema).valor;
      for (const sentinela of [NIL, MAX, NIL_MASKED]) {
        const { limpos: clean } = sanitizePlaceholderUuids({ [field]: schema }, { [field]: sentinela });
        const after = schema.safeParse(clean[field]);
        if (after.success && after.data !== ausente) vazam.push(`${tool}.${field}`);
      }
    }

    expect(
      [...new Set(vazam)].sort(),
      "estes campos deixam o uuid inventado pelo modelo virar filtro. O efeito não é " +
        "erro: é consulta que casa zero linhas e volta vazia, e o modelo lê o vazio como " +
        '"não existe". Foi assim que uma paciente ficou sem consulta com a agenda livre.',
    ).toEqual([]);
  });

  it("MANDATORY field is not touched — the refusal that teaches is worth more than silence", () => {
    const { obrigatorios: mandatory } = fieldsOfUuid();
    for (const { campo: field, schema } of mandatory) {
      const { limpos: clean, descartados: discarded } = sanitizePlaceholderUuids({ [field]: schema }, { [field]: NIL });
      expect(discarded).toEqual([]);
      expect(clean[field]).toBe(NIL);
    }
  });

  it("uuid LEGITIMATE crosses intact — the guard cannot eat good data", () => {


    for (const { campo: field, schema } of fieldsOfUuid().opcionais) {
      const { limpos: clean, descartados: discarded } = sanitizePlaceholderUuids({ [field]: schema }, { [field]: GOOD });
      expect(discarded).toEqual([]);
      expect(clean[field]).toBe(GOOD);
    }
  });
});

describe("ehUuidDeAterro — o predicado", () => {
  it("Recognize the shapes that Zod misses", () => {
    expect(isPlaceholderUuid(NIL)).toBe(true);
    expect(isPlaceholderUuid(MAX)).toBe(true);
    expect(isPlaceholderUuid(NIL_MASKED)).toBe(true);
    expect(isPlaceholderUuid(MAX.toUpperCase())).toBe(true);
  });

  it("Does NOT recognize legitimate uuid, nor well-formed non-existent id", () => {


    expect(isPlaceholderUuid(GOOD)).toBe(false);
    expect(isPlaceholderUuid("11111111-1111-4111-8111-111111111111")).toBe(false);
    expect(isPlaceholderUuid("")).toBe(false);
    expect(isPlaceholderUuid(undefined)).toBe(false);
    expect(isPlaceholderUuid(42)).toBe(false);
  });

  it("Zod REALLY accepts sentries — that's why this guard exists", () => {
    const uuid = z.string().uuid();
    expect(uuid.safeParse(NIL).success).toBe(true);
    expect(uuid.safeParse(MAX).success).toBe(true);
    expect(uuid.safeParse("").success).toBe(false);
    expect(uuid.safeParse("null").success).toBe(false);
  });
});
