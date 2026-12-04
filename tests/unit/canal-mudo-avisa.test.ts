import { describe, expect, it } from "vitest";

import {
  avaliarCanal,
  DIAS_ATE_AVISAR,
  emModoDeTeste,
  numerosAutorizados,
  type CanalParaAvaliar,
} from "@/lib/channels/canal-mudo";

const NOW = new Date("2026-09-19T12:00:00.000Z");
const agoDays = (n: number): string =>
  new Date(NOW.getTime() - n * 86_400_000).toISOString();

function channel(over: Partial<CanalParaAvaliar> = {}): CanalParaAvaliar {
  return {
    id: "canal-1",
    organization_id: "org-1",
    status: "WORKING",
    archived_at: null,
    last_status_change_at: agoDays(DIAS_ATE_AVISAR + 1),
    metadata: { ai_gate: "allowlist", ai_test_phone_numbers: [] },
    ...over,
  };
}

describe("when the mute channel becomes a warning", () => {
  it("on, in test mode, without number and for days: warns", () => {
    const d = avaliarCanal(channel(), NOW);
    expect(d.acao).toBe("avisar");
    expect(d.acao === "avisar" && d.diasMudo).toBe(DIAS_ATE_AVISAR + 1);
  });

  it("newly connected DOES NOT notify you — it is the normal state of those who are in the wizard", () => {


    expect(avaliarCanal(channel({ last_status_change_at: agoDays(0) }), NOW).acao).toBe("aguardar");
    expect(
      avaliarCanal(channel({ last_status_change_at: agoDays(DIAS_ATE_AVISAR - 1) }), NOW).acao,
    ).toBe("aguardar");
  });

  it("on the exact day of the limit, let us know", () => {
    expect(avaliarCanal(channel({ last_status_change_at: agoDays(DIAS_ATE_AVISAR) }), NOW).acao).toBe(
      "avisar",
    );
  });

  it("channel that is not WORKING does not enter: someone else warns of dropped connection", () => {


    for (const status of ["STARTING", "SCAN_QR_CODE", "FAILED", "STOPPED", null]) {
      expect(avaliarCanal(channel({ status }), NOW).acao, `status ${status}`).toBe("aguardar");
    }
  });

  it("no date for change of situation, wait — don't kick the age of silence", () => {
    expect(avaliarCanal(channel({ last_status_change_at: null }), NOW).acao).toBe("aguardar");
    expect(avaliarCanal(channel({ last_status_change_at: "não é data" }), NOW).acao).toBe(
      "aguardar",
    );
  });
});

describe("when the warning ceases to be valid — the feedback loop", () => {
  it("gained authorized number: resolve", () => {
    const d = avaliarCanal(
      channel({ metadata: { ai_gate: "allowlist", ai_test_phone_numbers: ["+5511999990000"] } }),
      NOW,
    );
    expect(d).toEqual({ acao: "resolver", motivo: "ganhou_numero" });
  });

  it("left test mode (open to the public): resolves", () => {
    const d = avaliarCanal(channel({ metadata: { ai_gate: "open" } }), NOW);
    expect(d).toEqual({ acao: "resolver", motivo: "saiu_do_modo_de_teste" });
  });

  it("archived channel: resolves — retired connection is not an open problem", () => {
    const d = avaliarCanal(channel({ archived_at: "2026-09-18T10:00:00.000Z" }), NOW);
    expect(d).toEqual({ acao: "resolver", motivo: "canal_arquivado" });
  });

  it("resolving beats the wait: new channel that ALREADY has a number is not pending", () => {
    const d = avaliarCanal(
      channel({
        last_status_change_at: agoDays(0),
        metadata: { ai_gate: "allowlist", ai_test_phone_numbers: ["+5511999990000"] },
      }),
      NOW,
    );
    expect(d).toEqual({ acao: "resolver", motivo: "ganhou_numero" });
  });
});

describe("metadata reading — what the operator typed may arrive incorrectly", () => {
  it("missing, null, or other list counts as no number", () => {
    expect(numerosAutorizados(null)).toEqual([]);
    expect(numerosAutorizados({})).toEqual([]);
    expect(numerosAutorizados({ ai_test_phone_numbers: null })).toEqual([]);
    expect(numerosAutorizados({ ai_test_phone_numbers: "+5511999990000" })).toEqual([]);
  });

  it("empty entry within the list does not count as an authorized number", () => {


    expect(numerosAutorizados({ ai_test_phone_numbers: ["", "   "] })).toEqual([]);
    expect(
      avaliarCanal(channel({ metadata: { ai_gate: "allowlist", ai_test_phone_numbers: [""] } }), NOW)
        .acao,
    ).toBe("avisar");
  });

  it("test mode is read from `ai_gate`, as the runtime reads", () => {
    expect(emModoDeTeste({ ai_gate: "allowlist" })).toBe(true);
    expect(emModoDeTeste({ ai_gate: "open" })).toBe(false);
    expect(emModoDeTeste({ ai_gate_mode: "pre_go_live" })).toBe(false);
    expect(emModoDeTeste(null)).toBe(false);
  });
});
