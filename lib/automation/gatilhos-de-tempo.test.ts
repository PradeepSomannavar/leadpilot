import { describe, expect, it } from "vitest";

import {
  DIRECOES_DO_SILENCIO,
  GATILHO_ETAPA_PARADA,
  GATILHO_SILENCIO,
  ancoraDaEtapa,
  ancoraDoSilencio,
  chaveDeDisparoTemporal,
  colunaDaDirecao,
  configDaEtapaParada,
  configDoSilencio,
  naoDisparadosTemporais,
} from "./gatilhos-de-tempo";

const NOW = new Date("2026-09-25T12:00:00.000Z");
const days = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

describe("configuration of both triggers", () => {
  it("reads full silence configuration and applies defaults", () => {
    expect(configDoSilencio({ dias: 7, direcao: "da_equipe" })).toEqual({
      dias: 7,
      direcao: "da_equipe",
      pipeline_id: null,
      proteger_pela_agenda: false,
    });
  });

  it("accepts all three directions and rejects any other", () => {
    for (const direction of DIRECOES_DO_SILENCIO) {
      expect(configDoSilencio({ dias: 3, direcao: direction })?.direcao).toBe(direction);
    }
    expect(configDoSilencio({ dias: 3, direcao: "do_cliente_e_outros" })).toBeNull();
  });

  it("rejects malformed rows without crashing the cross-organization scan", () => {
    expect(configDoSilencio(null)).toBeNull();
    expect(configDoSilencio({})).toBeNull();
    expect(configDoSilencio({ dias: 0, direcao: "qualquer" })).toBeNull();
    expect(configDoSilencio({ dias: 7.5, direcao: "qualquer" })).toBeNull();
    expect(configDaEtapaParada({ dias: 30.5 })).toBeNull();


    expect(configDaEtapaParada({ dias: 30, pipeline_id: " " })?.pipeline_id).toBeNull();
    expect(configDaEtapaParada({ dias: 30, pipeline_id: "p1", proteger_pela_agenda: true })).toEqual({
      dias: 30,
      pipeline_id: "p1",
      stage_id: null,
      proteger_pela_agenda: true,
    });
  });

  it("trigger names match those used by the scan and screen", () => {
    expect(GATILHO_SILENCIO).toBe("lead.silent_for");
    expect(GATILHO_ETAPA_PARADA).toBe("lead.stage_stale");
  });

  it("each direction maps to the correct conversations column", () => {
    expect(colunaDaDirecao("da_equipe")).toBe("last_outbound_at");
    expect(colunaDaDirecao("do_cliente")).toBe("last_inbound_at");
    expect(colunaDaDirecao("qualquer")).toBe("last_message_at");
  });
});

describe("silence anchor — when the clock resets", () => {
  it("reaches N days from the direction's LAST message", () => {
    expect(ancoraDoSilencio(days(7), days(30), NOW, 7)).toBe(days(7));
    expect(ancoraDoSilencio(days(6.9), days(30), NOW, 7)).toBeNull();
  });

  it("a contact who never spoke counts from deal CREATION", () => {
    expect(ancoraDoSilencio(null, days(8), NOW, 7)).toBe(days(8));

    expect(ancoraDoSilencio(null, days(1), NOW, 7)).toBeNull();
  });
});

describe("stalled-stage anchor", () => {
  it("triggers after the card stays in the same stage for N days", () => {
    expect(ancoraDaEtapa(days(10), NOW, 7)).toBe(days(10));
    expect(ancoraDaEtapa(days(2), NOW, 7)).toBeNull();
  });

  it("rows without timestamps do not trigger: wait for the next timestamp", () => {
    expect(ancoraDaEtapa(null, NOW, 7)).toBeNull();
    expect(ancoraDaEtapa("não é data", NOW, 7)).toBeNull();
  });
});

describe("guard: once per episode, rearmed when the anchor changes", () => {
  it("the same anchor never triggers twice", () => {
    const issued = new Set([chaveDeDisparoTemporal("r1", "l1", days(7))]);
    const candidates = [{ leadId: "l1", ancora: days(7) }];
    expect(naoDisparadosTemporais(candidates, issued, "r1")).toEqual([]);
  });

  it("new messages change the anchor and make the pair eligible again", () => {

    const issued = new Set([chaveDeDisparoTemporal("r1", "l1", days(30))]);
    const candidates = [{ leadId: "l1", ancora: days(7) }];
    expect(naoDisparadosTemporais(candidates, issued, "r1")).toEqual(candidates);
  });

  it("guard is PER RULE: a sibling with a different N does not inherit the trigger", () => {
    const issued = new Set([chaveDeDisparoTemporal("r1", "l1", days(7))]);
    const candidates = [{ leadId: "l1", ancora: days(7) }];
    expect(naoDisparadosTemporais(candidates, issued, "r2")).toEqual(candidates);
  });

  it("the same silent deal remains eligible for ANOTHER rule", () => {
    const issued = new Set([chaveDeDisparoTemporal("r1", "l1", days(7))]);
    const candidates = [
      { leadId: "l1", ancora: days(7) },
      { leadId: "l2", ancora: days(9) },
    ];
    expect(naoDisparadosTemporais(candidates, issued, "r1").map((c) => c.leadId)).toEqual(["l2"]);
  });
});
