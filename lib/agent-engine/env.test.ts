import { describe, expect, it } from "vitest";

import { loadEnv } from "./env";

const REQUIRED: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  SUPABASE_DB_URL: "postgresql://u:p@localhost:5432/db",
  NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
};

describe("loadEnv — vazio é ausente (contrato BYOK do README)", () => {
  it("ANTHROPIC_API_KEY= (vazia) é tratada como ausente — worker sobe", () => {
    const env = loadEnv({ ...REQUIRED, ANTHROPIC_API_KEY: "" });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("opcional ausente = ok; default aplica em knob vazio", () => {
    const env = loadEnv({ ...REQUIRED, AGENT_MAX_STEPS: "" });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.AGENT_MAX_STEPS).toBe(8); // default, não NaN de coerce('')
    expect(env.AGENT_DISPATCH_CONSUMER).toBe("engine");
  });

  it("obrigatória VAZIA = erro claro nomeando a var (fail-fast preservado)", () => {
    expect(() => loadEnv({ ...REQUIRED, SUPABASE_DB_URL: "" })).toThrowError(
      /SUPABASE_DB_URL/,
    );
  });

  it("obrigatória ausente = mesmo erro claro", () => {
    const { SUPABASE_DB_URL: _omit, ...rest } = REQUIRED;
    expect(() => loadEnv(rest)).toThrowError(/SUPABASE_DB_URL/);
  });
});

describe("loadEnv — a chave da OpenAI existe no contrato do worker", () => {
  it("OPENAI_API_KEY é reconhecida e chega ao env do worker", () => {
    const env = loadEnv({ ...REQUIRED, OPENAI_API_KEY: "sk-proj-abc" });
    expect(env.OPENAI_API_KEY).toBe("sk-proj-abc");
  });

  it("vazia continua sendo ausente — mesmo contrato BYOK das demais", () => {
    const env = loadEnv({ ...REQUIRED, OPENAI_API_KEY: "" });
    expect(env.OPENAI_API_KEY).toBeUndefined();
  });
});

describe("loadEnv — a chave da OpenRouter existe no contrato do worker", () => {
  it("OPENROUTER_API_KEY é reconhecida e chega ao env do worker", () => {
    const env = loadEnv({ ...REQUIRED, OPENROUTER_API_KEY: "sk-or-v1-abc" });
    expect(env.OPENROUTER_API_KEY).toBe("sk-or-v1-abc");
  });

  it("vazia continua sendo ausente — mesmo contrato BYOK das demais", () => {
    const env = loadEnv({ ...REQUIRED, OPENROUTER_API_KEY: "" });
    expect(env.OPENROUTER_API_KEY).toBeUndefined();
  });

  it("var fora do schema continua sendo removida (o strip está vivo)", () => {
    const env = loadEnv({ ...REQUIRED, VAR_QUE_NAO_EXISTE_NO_SCHEMA: "x" });
    expect("VAR_QUE_NAO_EXISTE_NO_SCHEMA" in env).toBe(false);
  });
});

describe("loadEnv — teto do recuo ocioso do event_log (#3693)", () => {
  it("sem a variável no .env, o teto é 30s", () => {
    expect(loadEnv(REQUIRED).EVENT_LOG_DRAIN_IDLE_MAX_INTERVAL_MS).toBe(30_000);
  });

  it("vazia no .env vale o mesmo default de 30s", () => {
    const env = loadEnv({ ...REQUIRED, EVENT_LOG_DRAIN_IDLE_MAX_INTERVAL_MS: "" });
    expect(env.EVENT_LOG_DRAIN_IDLE_MAX_INTERVAL_MS).toBe(30_000);
  });
});

describe("AGENT_STOP_AFTER_FINAL_SEND — a parada do laço vem ligada", () => {
  it("ausente ou vazia = 'on': a parada vale para quem não mexeu no .env", () => {
    expect(loadEnv(REQUIRED).AGENT_STOP_AFTER_FINAL_SEND).toBe("on");
    expect(loadEnv({ ...REQUIRED, AGENT_STOP_AFTER_FINAL_SEND: "" }).AGENT_STOP_AFTER_FINAL_SEND).toBe("on");
  });

  it("'off' volta ao laço de sempre", () => {
    expect(loadEnv({ ...REQUIRED, AGENT_STOP_AFTER_FINAL_SEND: "off" }).AGENT_STOP_AFTER_FINAL_SEND).toBe("off");
  });

  it("aceita 'observe' e 'on', e recusa o resto nomeando a variável", () => {
    expect(loadEnv({ ...REQUIRED, AGENT_STOP_AFTER_FINAL_SEND: "observe" }).AGENT_STOP_AFTER_FINAL_SEND).toBe("observe");
    expect(loadEnv({ ...REQUIRED, AGENT_STOP_AFTER_FINAL_SEND: "on" }).AGENT_STOP_AFTER_FINAL_SEND).toBe("on");
    expect(() => loadEnv({ ...REQUIRED, AGENT_STOP_AFTER_FINAL_SEND: "sim" })).toThrowError(
      /AGENT_STOP_AFTER_FINAL_SEND/,
    );
  });
});

describe("loadEnv — LLM_TOOL_SCHEMA_SEM_PADRAO existe no contrato do worker", () => {
  it("'on' chega ao env do worker", () => {
    expect(loadEnv({ ...REQUIRED, LLM_TOOL_SCHEMA_SEM_PADRAO: "on" }).LLM_TOOL_SCHEMA_SEM_PADRAO).toBe("on");
  });

  it("vazia ou ausente continua ausente — o default é a constante do seam, não o schema", () => {
    expect(loadEnv({ ...REQUIRED, LLM_TOOL_SCHEMA_SEM_PADRAO: "" }).LLM_TOOL_SCHEMA_SEM_PADRAO).toBeUndefined();
    expect(loadEnv(REQUIRED).LLM_TOOL_SCHEMA_SEM_PADRAO).toBeUndefined();
  });
});
