import { describe, expect, it, vi } from "vitest";

import {
  normalizarChaveDeOrcamento,
  normalizarModoDeOrcamento,
} from "@/lib/agent-engine/edge/llm/orcamento";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { loadEnv } from "@/lib/agent-engine/env";

const ENV_MINIMO_DO_WORKER: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  SUPABASE_DB_URL: "postgresql://u:p@localhost:5432/db",
  NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
};

describe("normalizarChaveDeOrcamento — o operador escreve, e o produto entende", () => {
  it.each(["off", "false", "0", "no", "nao", "não", "disabled"])(
    "%s desliga a proteção",
    (grafia) => {
      expect(normalizarChaveDeOrcamento(grafia)).toBe("off");
    },
  );

  it("caixa e espaço não mudam o sentido — é um .env editado à mão", () => {
    expect(normalizarChaveDeOrcamento("OFF")).toBe("off");
    expect(normalizarChaveDeOrcamento("  off  ")).toBe("off");
    expect(normalizarChaveDeOrcamento("False")).toBe("off");
    expect(normalizarChaveDeOrcamento("NÃO")).toBe("off");
  });

  it("avisar e warn rebaixam, sem desligar", () => {
    expect(normalizarChaveDeOrcamento("avisar")).toBe("avisar");
    expect(normalizarChaveDeOrcamento("warn")).toBe("avisar");
    expect(normalizarChaveDeOrcamento("WARN")).toBe("avisar");
  });

  it.each([undefined, "", "on", "ON", "xpto", "yes", "true"])(
    "%s cai no lado que respeita a escolha da organização",
    (bruto) => {
      expect(normalizarChaveDeOrcamento(bruto)).toBe("on");
    },
  );

  it("as três saídas são alcançáveis (controle negativo)", () => {
    const saidas = new Set(["off", "avisar", "qualquer-coisa"].map(normalizarChaveDeOrcamento));
    expect([...saidas].sort()).toEqual(["avisar", "off", "on"]);
  });
});

describe("normalizarModoDeOrcamento — nulo é sempre a resposta mais frouxa", () => {
  it("os três valores do CHECK passam intactos", () => {
    expect(normalizarModoDeOrcamento("off")).toBe("off");
    expect(normalizarModoDeOrcamento("avisar")).toBe("avisar");
    expect(normalizarModoDeOrcamento("bloquear")).toBe("bloquear");
  });

  it.each([null, undefined, "", "OFF", "Bloquear", "xpto"])(
    "%s (o que o left join devolve para organização sem linha, ou lixo) vira off",
    (bruto) => {
      expect(normalizarModoDeOrcamento(bruto)).toBe("off");
    },
  );
});

describe("a chave chega ao produto pelos DOIS donos de env", () => {
  it("valor não reconhecido em lib/env.ts NÃO derruba o app", async () => {
    vi.resetModules();
    const anterior = process.env.AI_BUDGET_ENFORCEMENT;
    process.env.AI_BUDGET_ENFORCEMENT = "lixo-que-o-operador-digitou";
    try {
      const { env } = await import("@/lib/env");
      expect(env.AI_BUDGET_ENFORCEMENT).toBe("lixo-que-o-operador-digitou");
      // E o produto o entende como o lado seguro, não como bloqueio.
      expect(normalizarChaveDeOrcamento(env.AI_BUDGET_ENFORCEMENT)).toBe("on");
    } finally {
      if (anterior === undefined) delete process.env.AI_BUDGET_ENFORCEMENT;
      else process.env.AI_BUDGET_ENFORCEMENT = anterior;
      vi.resetModules();
    }
  });

  it("ausente em lib/env.ts cai no default 'on'", async () => {
    vi.resetModules();
    const anterior = process.env.AI_BUDGET_ENFORCEMENT;
    delete process.env.AI_BUDGET_ENFORCEMENT;
    try {
      const { env } = await import("@/lib/env");
      expect(env.AI_BUDGET_ENFORCEMENT).toBe("on");
    } finally {
      if (anterior !== undefined) process.env.AI_BUDGET_ENFORCEMENT = anterior;
      vi.resetModules();
    }
  });

  it("a chave sobrevive ao strip do Zod no env do WORKER", () => {
    const env = loadEnv({ ...ENV_MINIMO_DO_WORKER, AI_BUDGET_ENFORCEMENT: "off" });
    expect(env.AI_BUDGET_ENFORCEMENT).toBe("off");
  });

  it("vazia no worker é ausente — mesmo contrato das demais", () => {
    const env = loadEnv({ ...ENV_MINIMO_DO_WORKER, AI_BUDGET_ENFORCEMENT: "" });
    expect(env.AI_BUDGET_ENFORCEMENT).toBeUndefined();
  });

  it("valor não reconhecido não derruba o boot do WORKER", () => {
    const env = loadEnv({ ...ENV_MINIMO_DO_WORKER, AI_BUDGET_ENFORCEMENT: "lixo" });
    expect(normalizarChaveDeOrcamento(env.AI_BUDGET_ENFORCEMENT)).toBe("on");
  });

  it("llmEdgeConfigFromEnv leva a chave normalizada até o seam", () => {
    expect(llmEdgeConfigFromEnv({ AI_BUDGET_ENFORCEMENT: "off" }).budgetEnforcement).toBe("off");
    expect(llmEdgeConfigFromEnv({ AI_BUDGET_ENFORCEMENT: "avisar" }).budgetEnforcement).toBe("avisar");
    expect(llmEdgeConfigFromEnv({ AI_BUDGET_ENFORCEMENT: "false" }).budgetEnforcement).toBe("off");
    expect(llmEdgeConfigFromEnv({}).budgetEnforcement).toBe("on");
  });
});

describe(".env.example e .env.hostgator.example documentam a alavanca", () => {
  it("as duas pontas citam a variável (DoD 9)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    for (const arquivo of [".env.example", ".env.hostgator.example"]) {
      const texto = readFileSync(join(process.cwd(), arquivo), "utf8");
      expect(texto, `${arquivo} não documenta AI_BUDGET_ENFORCEMENT`).toContain(
        "AI_BUDGET_ENFORCEMENT",
      );
      // Documentar sem dizer como DESLIGAR seria documentar o inverso do que a
      // chave serve. É a única instrução que alguém procura às 2h da manhã.
      expect(texto, `${arquivo} não diz como desligar`).toMatch(/\boff\b/);
    }
  });
});
