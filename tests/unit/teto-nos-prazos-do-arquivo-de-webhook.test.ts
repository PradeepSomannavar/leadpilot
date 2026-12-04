import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { podarArquivoDeWebhooks } from "@/lib/channels/retencao-do-arquivo";
import { RETENCAO_TETO_DIAS } from "@/lib/retencao/politica";

const KNOBS = ["WEBHOOK_LOG_BODY_RETENTION_DAYS", "WEBHOOK_LOG_ROW_RETENTION_DAYS"] as const;
const DAY = 86_400_000;

// ─── The READING half: `lib/env.ts` ────────────────────────────────────────

function environmentMinimum(): void {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://teste.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-teste");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-teste");

  vi.stubEnv("AI_GATEWAY_API_KEY", "");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("OPENROUTER_API_KEY", "");
  vi.stubEnv("OPENAI_API_KEY", "");

  vi.stubEnv("IMPERSONATE_COOKIE_SECRET", "x".repeat(32));
}


async function loadEnv() {
  const notices: string[] = [];
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    notices.push(args.map(String).join(" "));
  });

  const { env } = await import("@/lib/env");
  return { env, avisos: notices };
}

beforeEach(() => {
  vi.resetModules();
  environmentMinimum();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("the reading of the knobs has a ceiling and says that there was", () => {
  it("9999999 becomes 36500 ON BOTH knobs, with the warning in the shape of the ceiling", async () => {
    for (const name of KNOBS) vi.stubEnv(name, "9999999");

    const { env, avisos: notices } = await loadEnv();

    expect(env.WEBHOOK_LOG_BODY_RETENTION_DAYS).toBe(RETENCAO_TETO_DIAS);
    expect(env.WEBHOOK_LOG_ROW_RETENTION_DAYS).toBe(RETENCAO_TETO_DIAS);
    for (const name of KNOBS) {
      expect(notices).toContain(
        `[env] ${name}=9999999 está acima do teto de ${RETENCAO_TETO_DIAS} dias — ` +
          `usando ${RETENCAO_TETO_DIAS}.`,
      );
    }
  });

  it("value WITHIN the range (and the ceiling itself) passes intact, without warning", async () => {


    vi.stubEnv("WEBHOOK_LOG_BODY_RETENTION_DAYS", "400");
    vi.stubEnv("WEBHOOK_LOG_ROW_RETENTION_DAYS", String(RETENCAO_TETO_DIAS));

    const { env, avisos: notices } = await loadEnv();

    expect(env.WEBHOOK_LOG_BODY_RETENTION_DAYS).toBe(400);
    expect(env.WEBHOOK_LOG_ROW_RETENTION_DAYS).toBe(RETENCAO_TETO_DIAS);
    expect(notices.filter((a) => a.includes("acima do teto"))).toEqual([]);
  });

  it("without the var written, the default of each knob (7 and 90) remains intact", async () => {
    const { env, avisos: notices } = await loadEnv();

    expect(env.WEBHOOK_LOG_BODY_RETENTION_DAYS).toBe(7);
    expect(env.WEBHOOK_LOG_ROW_RETENTION_DAYS).toBe(90);
    expect(notices.filter((a) => a.includes("acima do teto"))).toEqual([]);
  });
});



function adminThatNotesCortes(cortes: string[]) {
  const chain = () => {
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.is = () => q;
    q.lte = () => q;
    q.update = () => q;
    q.delete = () => q;
    q.order = () => q;
    q.lt = (column: string, value: string) => {
      cortes.push(value);
      return q;
    };
    q.limit = () => Promise.resolve({ data: [], error: null });
    return q;
  };
  return { from: () => chain() } as never;
}


function cutAgoDays(value: string, days: number, now: number): boolean {
  const t = new Date(value).getTime();
  if (Number.isNaN(t)) return false;
  const expected = now - days * DAY;
  return t <= expected + 60_000 && t >= expected - 60_000;
}

describe("the pruning cut has the same roof", () => {
  it("1e9 does not throw RangeError and 9999999 does not become year −25353: both cut to the ceiling", async () => {
    const cortes: string[] = [];
    const r = await podarArquivoDeWebhooks(adminThatNotesCortes(cortes), {
      diasComCorpo: 1e9,
      diasParaApagar: 9999999,
    });

    expect(r).toEqual({ esvaziadas: 0, apagadas: 0, temMais: false });
    expect(cortes).toHaveLength(2);
    const now = Date.now();
    expect(cutAgoDays(cortes[0] ?? "", RETENCAO_TETO_DIAS, now)).toBe(true);
    expect(cutAgoDays(cortes[1] ?? "", RETENCAO_TETO_DIAS, now)).toBe(true);
  });

  it("deadline WITHIN the interval passes intact — the ceiling does not shorten what is reasonable", async () => {
    const cortes: string[] = [];
    await podarArquivoDeWebhooks(adminThatNotesCortes(cortes), {
      diasComCorpo: 90,
      diasParaApagar: 400,
    });

    const now = Date.now();
    expect(cutAgoDays(cortes[0] ?? "", 90, now)).toBe(true);
    expect(cutAgoDays(cortes[1] ?? "", 400, now)).toBe(true);
  });
});
