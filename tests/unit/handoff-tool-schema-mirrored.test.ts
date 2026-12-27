import { describe, expect, it } from "vitest";
import { z } from "zod";

import { AGENT_TOOL_DEFS } from "@/lib/agent-engine/agent/inbound-turn";
import { requestHumanHandoffInputSchema } from "@/lib/agent-engine/agent/human-handoff";


function keys(schema: z.ZodType): string[] {
  const shape = (schema as unknown as { def?: { shape?: Record<string, unknown> } }).def?.shape;
  expect(shape, "o schema deixou de ser um objeto — a sonda ficaria cega").toBeDefined();
  return Object.keys(shape ?? {}).sort();
}

const LARGO = AGENT_TOOL_DEFS.request_human_handoff.inputSchema as unknown as z.ZodType;

describe("both sides of the traversal tool schema", () => {
  it("the keys are the SAME set", () => {
    expect(keys(LARGO)).toEqual(keys(requestHumanHandoffInputSchema as unknown as z.ZodType));
  });

  it("the probe is not empty: the set has the reason and the fields that the person will read", () => {

    expect(keys(LARGO)).toEqual(["cliente_quer", "motivo_codigo", "o_que_tentei", "por_que", "reason"]);
  });

  it("every field on the side that the model reads has `.describe()`", () => {
    const shape = (LARGO as unknown as { def: { shape: Record<string, z.ZodType> } }).def.shape;
    for (const [name, field] of Object.entries(shape)) {
      const description = (field as unknown as { description?: string }).description;
      expect(description ?? "", `o campo ${name} não ensina nada ao modelo`).not.toBe("");
    }
  });

  it("the tool description tells you to fill in the fields — this is the only instruction that the model receives", () => {
    const d = AGENT_TOOL_DEFS.request_human_handoff.description;
    expect(d).toContain("por_que");
    expect(d).toContain("o_que_tentei");
    expect(d).toContain("cliente_quer");
  });

  it("whitelist remains STRICT: forged field is rejected, not removed silently", () => {
    const r = requestHumanHandoffInputSchema.safeParse({ por_que: "não consigo", inventado: 1 });
    expect(r.success, "strip silencioso esconde do modelo que ele escreveu errado").toBe(false);
  });

  it("the payload that the model writes most passes in full", () => {
    const r = requestHumanHandoffInputSchema.safeParse({
      por_que: "o desconto que ele pede está fora da minha alçada",
      o_que_tentei: [{ o_que: "busquei a política na base", desfecho: "o teto é 10%" }],
      cliente_quer: "20% de desconto na renovação",
    });
    expect(r.success).toBe(true);
  });

  it("`reason` survives as synonym — old caller doesn't break", () => {
    expect(requestHumanHandoffInputSchema.safeParse({ reason: "cliente irritado" }).success).toBe(
      true,
    );
  });

  it.each(["requested_human", "critical_stage"])("both sides accept %s", (reason_code) => {
    const payload = { motivo_codigo: reason_code, por_que: "a equipe precisa concluir esta etapa" };
    expect(LARGO.parse(payload)).toEqual(payload);
    expect(requestHumanHandoffInputSchema.parse(payload)).toEqual(payload);
  });

  it("the wide side lets the runtime teach about invalid code", () => {
    const payload = { motivo_codigo: "inventado" };
    expect(LARGO.safeParse(payload).success).toBe(true);
    expect(requestHumanHandoffInputSchema.safeParse(payload).success).toBe(false);
  });

  it("the model learns both options and when NOT to use critical step", () => {
    const shape = (LARGO as unknown as { def: { shape: Record<string, z.ZodType> } }).def.shape;
    const description = shape.motivo_codigo?.description;
    expect(description).toContain("requested_human");
    expect(description).toContain("critical_stage");
    expect(description).toContain("Don't use critical_stage just because the customer mentioned booking.");
  });
});
