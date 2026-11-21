import { describe, expect, it, vi } from "vitest";

import { testRunSchema } from "@/lib/ai/agents/validation";
import { etiquetasParaOMatcher } from "@/lib/agent-engine/agent/etiquetas-do-matcher";
import type { TurnPreview } from "@/lib/agent-engine/agent/preview";
import type { LoadedSkill } from "@/lib/agent-engine/agent/skills";
import type { Logger } from "@/lib/agent-engine/obs/logger";

const mensagem = { sample_message: "quero um orçamento" };

const logFalso = () =>
  ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }) as unknown as Logger;

const skillDeEtiqueta: LoadedSkill = {
  versionId: "v-odonto",
  name: "odonto",
  description: "d",
  body: "corpo",
  matcher: { any_keywords: ["nunca-aparece"], any_tags: ["estetica"] },
  manifest: [],
};

describe("testRunSchema aceita as etiquetas simuladas", () => {
  it("sem sample_tags o schema sai como antes: nenhuma chave nova", () => {
    const parsed = testRunSchema.parse(mensagem);
    expect("sample_tags" in parsed).toBe(false);
  });

  it("normaliza como o CRM guarda: minúscula, sem espaço, sem repetida", () => {
    expect(testRunSchema.parse({ ...mensagem, sample_tags: [" Estetica ", "estetica", "VIP"] })).toMatchObject({
      sample_tags: ["estetica", "vip"],
    });
  });

  it("aceita até 20 e recusa a 21ª", () => {
    const vinte = Array.from({ length: 20 }, (_, i) => `tag${i}`);
    expect(testRunSchema.safeParse({ ...mensagem, sample_tags: vinte }).success).toBe(true);
    expect(
      testRunSchema.safeParse({ ...mensagem, sample_tags: [...vinte, "tag20"] }).success,
    ).toBe(false);
  });

  it("continua fechado: campo a mais é recusado", () => {
    expect(testRunSchema.safeParse({ ...mensagem, organization_id: "x" }).success).toBe(false);
  });
});

describe("a prévia entrega as etiquetas simuladas ao matcher", () => {
  const previaCom = (extra: Partial<TurnPreview>) => ({ ...extra }) as unknown as TurnPreview;
  const poolQueNaoDeveSerConsultado = () => ({ query: vi.fn() }) as never;

  it("prévia com tags: o matcher recebe exatamente as etiquetas simuladas, sem consultar o banco", async () => {
    const pool = poolQueNaoDeveSerConsultado();
    const out = await etiquetasParaOMatcher(
      pool,
      "org-1",
      "conv-1",
      [skillDeEtiqueta],
      previaCom({ tags: ["estetica"] }),
      logFalso(),
    );
    expect(out).toEqual(["estetica"]);
    expect((pool as { query: ReturnType<typeof vi.fn> }).query).not.toHaveBeenCalled();
  });

  it("prévia sem tags (o Testar sem etiqueta simulada): lista vazia, como antes", async () => {
    const out = await etiquetasParaOMatcher(
      poolQueNaoDeveSerConsultado(),
      "org-1",
      "conv-1",
      [skillDeEtiqueta],
      previaCom({}),
      logFalso(),
    );
    expect(out).toEqual([]);
  });
});
