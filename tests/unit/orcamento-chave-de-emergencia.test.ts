import { describe, expect, it, vi } from "vitest";

import {
  normalizarChaveDeOrcamento,
  normalizarModoDeOrcamento,
} from "@/lib/agent-engine/edge/llm/orcamento";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { loadEnv } from "@/lib/agent-engine/env";

const ENV_MINIMUM_DO_WORKER: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  SUPABASE_DB_URL: "postgresql://u:p@localhost:5432/db",
  NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
};

describe("normalizeChaveDeOrcamento — the operator writes, and the product understands", () => {
  it.each(["off", "false", "0", "no", "nao", "não", "disabled"])(
    "%s turns off protection",
    (grafia) => {
      expect(normalizarChaveDeOrcamento(grafia)).toBe("off");
    },
  );

  it("box and space don't change the meaning — it's a hand-edited .env", () => {
    expect(normalizarChaveDeOrcamento("OFF")).toBe("off");
    expect(normalizarChaveDeOrcamento("  off  ")).toBe("off");
    expect(normalizarChaveDeOrcamento("False")).toBe("off");
    expect(normalizarChaveDeOrcamento("NÃO")).toBe("off");
  });

  it("warn and warn downgrade, without turning off", () => {
    expect(normalizarChaveDeOrcamento("avisar")).toBe("avisar");
    expect(normalizarChaveDeOrcamento("warn")).toBe("avisar");
    expect(normalizarChaveDeOrcamento("WARN")).toBe("avisar");
  });

  it.each([undefined, "", "on", "ON", "xpto", "yes", "true"])(
    "%s falls on the side that respects the organization's choice",
    (bruto) => {
      expect(normalizarChaveDeOrcamento(bruto)).toBe("on");
    },
  );

  it("all three outputs are reachable (negative control)", () => {
    const exits = new Set(["off", "avisar", "qualquer-coisa"].map(normalizarChaveDeOrcamento));
    expect([...exits].sort()).toEqual(["avisar", "off", "on"]);
  });
});

describe("normalizeBudgetMode — null is always the loosest answer", () => {
  it("the three CHECK values pass intact", () => {
    expect(normalizarModoDeOrcamento("off")).toBe("off");
    expect(normalizarModoDeOrcamento("avisar")).toBe("avisar");
    expect(normalizarModoDeOrcamento("bloquear")).toBe("bloquear");
  });

  it.each([null, undefined, "", "OFF", "Bloquear", "xpto"])(
    "%s (what the left join returns for organization without a line, or garbage) turns off",
    (bruto) => {
      expect(normalizarModoDeOrcamento(bruto)).toBe("off");
    },
  );
});

describe("the key arrives at the product by TWO env owners", () => {
  it("unrecognized value in lib/env.ts DOES NOT crash the app", async () => {
    vi.resetModules();
    const previous = process.env.AI_BUDGET_ENFORCEMENT;
    process.env.AI_BUDGET_ENFORCEMENT = "lixo-que-o-operador-digitou";
    try {
      const { env } = await import("@/lib/env");
      expect(env.AI_BUDGET_ENFORCEMENT).toBe("lixo-que-o-operador-digitou");

      expect(normalizarChaveDeOrcamento(env.AI_BUDGET_ENFORCEMENT)).toBe("on");
    } finally {
      if (previous === undefined) delete process.env.AI_BUDGET_ENFORCEMENT;
      else process.env.AI_BUDGET_ENFORCEMENT = previous;
      vi.resetModules();
    }
  });

  it("missing in lib/env.ts falls to default 'on'", async () => {
    vi.resetModules();
    const previous = process.env.AI_BUDGET_ENFORCEMENT;
    delete process.env.AI_BUDGET_ENFORCEMENT;
    try {
      const { env } = await import("@/lib/env");
      expect(env.AI_BUDGET_ENFORCEMENT).toBe("on");
    } finally {
      if (previous !== undefined) process.env.AI_BUDGET_ENFORCEMENT = previous;
      vi.resetModules();
    }
  });

  it("the key survives Zod's strip in the WORKER env", () => {
    const env = loadEnv({ ...ENV_MINIMUM_DO_WORKER, AI_BUDGET_ENFORCEMENT: "off" });
    expect(env.AI_BUDGET_ENFORCEMENT).toBe("off");
  });

  it("empty in the worker is absent — same contract as the others", () => {
    const env = loadEnv({ ...ENV_MINIMUM_DO_WORKER, AI_BUDGET_ENFORCEMENT: "" });
    expect(env.AI_BUDGET_ENFORCEMENT).toBeUndefined();
  });

  it("unrecognized value does not crash WORKER boot", () => {
    const env = loadEnv({ ...ENV_MINIMUM_DO_WORKER, AI_BUDGET_ENFORCEMENT: "lixo" });
    expect(normalizarChaveDeOrcamento(env.AI_BUDGET_ENFORCEMENT)).toBe("on");
  });

  it("llmEdgeConfigFromEnv takes the normalized key to the seam", () => {
    expect(llmEdgeConfigFromEnv({ AI_BUDGET_ENFORCEMENT: "off" }).budgetEnforcement).toBe("off");
    expect(llmEdgeConfigFromEnv({ AI_BUDGET_ENFORCEMENT: "avisar" }).budgetEnforcement).toBe("avisar");
    expect(llmEdgeConfigFromEnv({ AI_BUDGET_ENFORCEMENT: "false" }).budgetEnforcement).toBe("off");
    expect(llmEdgeConfigFromEnv({}).budgetEnforcement).toBe("on");
  });
});

describe(".env.example e .env.hostgator.example documentam a alavanca", () => {
  it("both ends quote variable (DoD 9)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    for (const file of [".env.example", ".env.hostgator.example"]) {
      const text = readFileSync(join(process.cwd(), file), "utf8");
      expect(text, `${file} não documenta AI_BUDGET_ENFORCEMENT`).toContain(
        "AI_BUDGET_ENFORCEMENT",
      );


      expect(text, `${file} não diz como desligar`).toMatch(/\boff\b/);
    }
  });
});
