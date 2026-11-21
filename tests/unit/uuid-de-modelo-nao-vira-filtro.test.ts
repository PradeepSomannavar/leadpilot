import { describe, expect, it } from "vitest";
import { z } from "zod";

import { allTools } from "@/lib/mcp/tools";
import { ehUuidDeAterro, higienizarUuidsDeAterro } from "@/lib/mcp/uuid-de-aterro";

/** As sentinelas — o que um modelo escreve quando quer dizer "não sei". */
const NIL = "00000000-0000-0000-0000-000000000000";
const MAX = "ffffffff-ffff-ffff-ffff-ffffffffffff";
/** A nil vestida de v4, que um modelo "caprichoso" produz. */
const NIL_MASCARADA = "00000000-0000-4000-8000-000000000000";
/** Um uuid legítimo — o controle que separa "sentinela" de "uuid qualquer". */
const BOM = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

type Shape = Record<string, z.ZodTypeAny>;

/** O campo é um uuid? Perguntado ao schema, com controle negativo. */
function ehCampoUuid(s: z.ZodTypeAny): boolean {
  return (
    s.safeParse(BOM).success &&
    !s.safeParse("nao-e-uuid").success &&
    !s.safeParse("zzzzzzzz-zzzz-4zzz-8zzz-zzzzzzzzzzzz").success
  );
}

/** O campo aceita ausência? É isto que separa opcional de obrigatório. */
function aceitaAusencia(s: z.ZodTypeAny): { sim: boolean; valor: unknown } {
  const r = s.safeParse(undefined);
  return { sim: r.success, valor: r.success ? r.data : undefined };
}

interface CampoUuid {
  tool: string;
  campo: string;
  schema: z.ZodTypeAny;
}

function camposDeUuid(): { opcionais: CampoUuid[]; obrigatorios: CampoUuid[] } {
  const opcionais: CampoUuid[] = [];
  const obrigatorios: CampoUuid[] = [];
  for (const t of allTools) {
    for (const [campo, schema] of Object.entries((t.inputSchema ?? {}) as Shape)) {
      if (typeof schema?.safeParse !== "function") continue;
      if (!ehCampoUuid(schema)) continue;
      (aceitaAusencia(schema).sim ? opcionais : obrigatorios).push({ tool: t.name, campo, schema });
    }
  }
  return { opcionais, obrigatorios };
}

describe("o uuid que o modelo inventa não vira filtro", () => {
  it("a varredura ENCONTRA campos — uma lista vazia passaria por vacuidade", () => {
    const { opcionais, obrigatorios } = camposDeUuid();
    expect(opcionais.length).toBeGreaterThanOrEqual(20);
    expect(obrigatorios.length).toBeGreaterThanOrEqual(10);
  });

  it("TODO campo de uuid opcional colapsa a sentinela para a ausência", () => {
    const vazam: string[] = [];
    for (const { tool, campo, schema } of camposDeUuid().opcionais) {
      const ausente = aceitaAusencia(schema).valor;
      for (const sentinela of [NIL, MAX, NIL_MASCARADA]) {
        const { limpos } = higienizarUuidsDeAterro({ [campo]: schema }, { [campo]: sentinela });
        const depois = schema.safeParse(limpos[campo]);
        if (depois.success && depois.data !== ausente) vazam.push(`${tool}.${campo}`);
      }
    }

    expect(
      [...new Set(vazam)].sort(),
      "estes campos deixam o uuid inventado pelo modelo virar filtro. O efeito não é " +
        "erro: é consulta que casa zero linhas e volta vazia, e o modelo lê o vazio como " +
        '"não existe". Foi assim que uma paciente ficou sem consulta com a agenda livre.',
    ).toEqual([]);
  });

  it("campo OBRIGATÓRIO não é tocado — a recusa que ensina vale mais que o silêncio", () => {
    const { obrigatorios } = camposDeUuid();
    for (const { campo, schema } of obrigatorios) {
      const { limpos, descartados } = higienizarUuidsDeAterro({ [campo]: schema }, { [campo]: NIL });
      expect(descartados).toEqual([]);
      expect(limpos[campo]).toBe(NIL);
    }
  });

  it("uuid LEGÍTIMO atravessa intacto — a guarda não pode comer dado bom", () => {
    // O controle positivo do predicado. Sem ele, um `ehUuidDeAterro` que
    // devolvesse `true` para tudo faria os dois casos acima passarem.
    for (const { campo, schema } of camposDeUuid().opcionais) {
      const { limpos, descartados } = higienizarUuidsDeAterro({ [campo]: schema }, { [campo]: BOM });
      expect(descartados).toEqual([]);
      expect(limpos[campo]).toBe(BOM);
    }
  });
});

describe("ehUuidDeAterro — o predicado", () => {
  it("reconhece as formas que o Zod deixa passar", () => {
    expect(ehUuidDeAterro(NIL)).toBe(true);
    expect(ehUuidDeAterro(MAX)).toBe(true);
    expect(ehUuidDeAterro(NIL_MASCARADA)).toBe(true);
    expect(ehUuidDeAterro(MAX.toUpperCase())).toBe(true);
  });

  it("NÃO reconhece uuid legítimo, nem id inexistente bem formado", () => {
    // A fronteira do predicado, e ela é deliberada: "não resolve" é pergunta de
    // negócio, respondida lá embaixo com um desfecho que ensina o modelo.
    expect(ehUuidDeAterro(BOM)).toBe(false);
    expect(ehUuidDeAterro("11111111-1111-4111-8111-111111111111")).toBe(false);
    expect(ehUuidDeAterro("")).toBe(false);
    expect(ehUuidDeAterro(undefined)).toBe(false);
    expect(ehUuidDeAterro(42)).toBe(false);
  });

  it("o Zod REALMENTE aceita as sentinelas — é por isso que esta guarda existe", () => {
    const uuid = z.string().uuid();
    expect(uuid.safeParse(NIL).success).toBe(true);
    expect(uuid.safeParse(MAX).success).toBe(true);
    expect(uuid.safeParse("").success).toBe(false);
    expect(uuid.safeParse("null").success).toBe(false);
  });
});
