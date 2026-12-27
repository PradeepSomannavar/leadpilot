import { createAnthropic } from "@ai-sdk/anthropic";
import { asSchema, generateText, tool, type FlexibleSchema } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { llmEdgeConfigFromEnv } from "./credentials";
import { buildStablePrefix, DEFAULT_SCHEMA_WITHOUT_DEFAULTS, schemaForProvider } from "./stable-prefix";

const REPLY = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  content: [{ type: "text", text: "ok" }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
};

const SCHEMA = z.object({
  id: z.string().uuid(),
  quando: z.string().datetime({ offset: true }),
  email: z.string().email(),
  dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),

  pattern: z.string(),
  format: z.string(),
});

function prefix(schemaWithoutPattern?: boolean) {
  return buildStablePrefix({
    system: "Você é o atendente da loja.",
    tools: {
      b_marcar: tool({ description: "marca", inputSchema: SCHEMA }),
      a_preco: tool({ description: "preço", inputSchema: z.object({}) }),
    },
    cacheTtl: "1h",
    ...(schemaWithoutPattern === undefined ? {} : { esquemaSemPadrao: schemaWithoutPattern }),
  });
}

type WireSchema = {
  $schema?: unknown;
  properties: Record<string, Record<string, unknown>>;
};

async function bodySchemas(schemaWithoutPattern?: boolean): Promise<Record<string, WireSchema>> {
  let body: { tools?: Array<{ name: string; input_schema: WireSchema }> } = {};
  const model = createAnthropic({
    apiKey: "chave-falsa-do-teste",
    fetch: async (_url, init) => {
      body = JSON.parse(String(init?.body)) as typeof body;
      return new Response(JSON.stringify({ ...REPLY, model: "claude-sonnet-5" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  })("claude-sonnet-5");
  const p = prefix(schemaWithoutPattern);
  await generateText({
    model,
    system: p.system,
    messages: [{ role: "user", content: "oi" }],
    tools: p.tools,
    maxOutputTokens: 64,
  });
  return Object.fromEntries((body.tools ?? []).map((t) => [t.name, t.input_schema]));
}

describe("the schema sent in the request body", () => {
  it.each([false, true])("⭐ no `$schema` on any tool (knob=%s)", async (withoutPattern) => {
    const schemas = await bodySchemas(withoutPattern);
    expect(Object.keys(schemas).sort()).toEqual(["a_preco", "b_marcar"]);
    for (const e of Object.values(schemas)) expect(e).not.toHaveProperty("$schema");
  });

  it("⭐ knob on: id, date and email retain `format` without `pattern`", async () => {
    const { b_marcar: b_book } = await bodySchemas(true);
    for (const field of ["id", "quando", "email"]) {
      expect(b_book!.properties[field], field).toHaveProperty("format");
      expect(b_book!.properties[field], field).not.toHaveProperty("pattern");
    }
  });

  it("knob on: `pattern` without `format` (a real regex) stays", async () => {
    const { b_marcar: b_book } = await bodySchemas(true);
    expect(b_book!.properties.dia).toHaveProperty("pattern");
    expect(b_book!.properties.dia).not.toHaveProperty("format");
  });

  it("fields named `pattern` and `format` remain in properties", async () => {
    for (const withoutPattern of [false, true]) {
      const { b_marcar: b_book } = await bodySchemas(withoutPattern);
      expect(Object.keys(b_book!.properties).sort()).toEqual(
        ["dia", "email", "format", "id", "pattern", "quando"],
      );
    }
  });

  it("knob off: the id `pattern` stays (previous behavior)", async () => {
    const { b_marcar: b_book } = await bodySchemas(false);
    expect(b_book!.properties.id).toHaveProperty("pattern");
    expect(b_book!.properties.id).toHaveProperty("format", "uuid");
  });

  it("an absent option uses the single default (ESQUEMA_SEM_PADRAO_PADRAO)", async () => {
    const { b_marcar: b_book } = await bodySchemas(undefined);
    expect("pattern" in b_book!.properties.id!).toBe(!DEFAULT_SCHEMA_WITHOUT_DEFAULTS);
  });
});

describe("validation remains zod validation", () => {
  it.each([false, true])("a non-uuid id is rejected (knob=%s)", async (withoutPattern) => {
    const tools = prefix(withoutPattern).tools!;
    const validate = asSchema(tools.b_marcar!.inputSchema).validate!;
    const valid = {
      id: "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b",
      quando: "2026-10-31T10:00:00-03:00",
      email: "cliente@exemplo.com",
      dia: "2026-10-31",
      pattern: "x",
      format: "y",
    };
    expect((await validate(valid)).success).toBe(true);
    expect((await validate({ ...valid, id: "nao-e-uuid" })).success).toBe(false);
  });
});

describe("the cache breakpoint has not moved", () => {
  it("cacheControl only on the last tool in order", () => {
    const tools = prefix(true).tools!;
    expect(Object.keys(tools)).toEqual(["a_preco", "b_marcar"]);
    expect(tools.a_preco!.providerOptions).toBeUndefined();
    expect(tools.b_marcar!.providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral", ttl: "1h" } },
    });
  });
});

describe("knob off: apart from `$schema`, the wire schema is what zod generates", () => {
  it("⭐ across all catalog and native tools", async () => {
    const { allTools } = await import("@/lib/mcp/tools");
    const { shapeToZodObject } = await import("@/lib/ai/runtime/tools");
    const { AGENT_TOOL_DEFS, SCHEDULE_FOLLOWUP_WITH_DEAL: SCHEDULE_FOLLOWUP_WITH_DEAL } = await import(
      "@/lib/agent-engine/agent/inbound-turn"
    );
    const schemas: Array<[string, FlexibleSchema<unknown>]> = [
      ...allTools.map(
        (t) =>
          [t.name, shapeToZodObject(t.inputSchema as Record<string, z.ZodTypeAny>)] as [
            string,
            FlexibleSchema<unknown>,
          ],
      ),
      ...Object.entries(AGENT_TOOL_DEFS).map(
        ([name, d]) => [name, d.inputSchema] as [string, FlexibleSchema<unknown>],
      ),
      ["schedule_followup (com negócio)", SCHEDULE_FOLLOWUP_WITH_DEAL.inputSchema],
    ];
    let withPattern = 0;
    for (const [name, schema] of schemas) {
      const { $schema: _meta, ...raw } = (await asSchema(schema).jsonSchema) as Record<string, unknown>;
      const wire = await schemaForProvider(schema, { semPadrao: false });
      expect(wire, name).toEqual(raw);
      if (JSON.stringify(wire).includes('"pattern"')) withPattern += 1;
    }

    expect(schemas.length).toBeGreaterThan(50);
    expect(withPattern).toBeGreaterThan(10);
  });
});

describe("LLM_TOOL_SCHEMA_SEM_PADRAO reaches the seam configuration", () => {
  it("absent means the single default; 'on' enables; 'off' disables", () => {
    expect(llmEdgeConfigFromEnv({}).esquemaSemPadrao).toBe(DEFAULT_SCHEMA_WITHOUT_DEFAULTS);
    expect(llmEdgeConfigFromEnv({ LLM_TOOL_SCHEMA_SEM_PADRAO: "on" }).esquemaSemPadrao).toBe(true);
    expect(llmEdgeConfigFromEnv({ LLM_TOOL_SCHEMA_SEM_PADRAO: "off" }).esquemaSemPadrao).toBe(false);
  });

  it("a value other than on/off throws with the variable name", () => {
    expect(() => llmEdgeConfigFromEnv({ LLM_TOOL_SCHEMA_SEM_PADRAO: "talvez" })).toThrow(
      /LLM_TOOL_SCHEMA_SEM_PADRAO/,
    );
  });
});
