import { describe, expect, it } from "vitest";

import { avisoDoEspelhoRecusado, type MirrorReason } from "@/lib/agent-engine/edge/crm/move-lead-stage";
import { ehAvisoDeEtapa, tituloDoAvisoDeEtapa } from "@/lib/leads/aviso-de-etapa";
import { IDIOMAS } from "@/lib/i18n/idiomas";
import { farejarAudio, somDoAviso, sonsNovos } from "@/lib/notifications/sons-da-org";

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)).concat(Array(16).fill(0)));

const noticeOfStage = (idioma: (typeof IDIOMAS)[number]) => ({
  kind: "other",
  ref_kind: "lead",
  title: tituloDoAvisoDeEtapa("Pedido confirmado", idioma),
});

describe("what sound does each warning ask for", () => {
  it("person request → person sound; business in stage warning → stage sound", () => {
    expect(somDoAviso({ kind: "handoff", ref_kind: "conversation" })).toBe("pessoa");
    expect(somDoAviso(noticeOfStage("en"))).toBe("venda");
    expect(somDoAviso({ kind: "job_dead", ref_kind: "conversation" })).toBeNull();
    expect(somDoAviso({ kind: "other", ref_kind: "channel_session" })).toBeNull();
  });

  it("the step warning is recognized in every language served", () => {
    expect(IDIOMAS.length).toBeGreaterThan(0);
    for (const idioma of IDIOMAS) {
      expect(ehAvisoDeEtapa(noticeOfStage(idioma)), idioma).toBe(true);
      expect(somDoAviso(noticeOfStage(idioma)), idioma).toBe("venda");
    }
  });

  it("the mirror refused warning (also `other` + business) does NOT play the step sound", () => {

    const reasons: MirrorReason[] = [
      "not_configured",
      "human_conflict",
      "fora_do_escopo",
      "perda_sem_motivo",
      "campos_obrigatorios",
      "crm_error",
      "crm_unavailable",
    ];
    let medidos = 0;
    for (const reason of reasons) {
      const notice = avisoDoEspelhoRecusado({ motivo: reason, detalhe: "detalhe", etapaDeDestino: "Pedido confirmado" });
      if (!notice) continue;
      medidos += 1;
      const item = { kind: "other", ref_kind: "lead", title: notice.title };
      expect(ehAvisoDeEtapa(item), notice.title).toBe(false);
      expect(somDoAviso(item), notice.title).toBeNull();
    }

    expect(medidos).toBeGreaterThanOrEqual(3);
  });

  it("`other` + business without stage notice title does not touch anything", () => {
    expect(somDoAviso({ kind: "other", ref_kind: "lead", title: "Outro aviso qualquer" })).toBeNull();
    expect(somDoAviso({ kind: "other", ref_kind: "lead" })).toBeNull();
  });

  it("AI without balance at provider → person sound (responses stop until someone recharges)", () => {
    expect(somDoAviso({ kind: "other", ref_kind: "ai_provider_credential" })).toBe("pessoa");
  });

  it("proposal drafted by AI → person sound (only one person reviews and sends)", () => {
    expect(somDoAviso({ kind: "proposta_pronta_para_revisao", ref_kind: "proposal" })).toBe("pessoa");


    expect(somDoAviso({ kind: "proposta_travada", ref_kind: "proposal" })).toBeNull();
  });

  it("the new proposal among the sounds that play — and a warning already seen does not repeat", () => {
    const seen = new Set(["a"]);
    expect(
      sonsNovos(seen, [
        { id: "a", kind: "proposta_pronta_para_revisao", ref_kind: "proposal" },
        { id: "p1", kind: "proposta_pronta_para_revisao", ref_kind: "proposal" },
      ]),
    ).toEqual(["pessoa"]);
  });

  it("opening the page with old warnings doesn't touch anything", () => {
    expect(sonsNovos(null, [{ id: "a", kind: "handoff", ref_kind: null }])).toEqual([]);
  });

});

describe("the file type comes from the bytes", () => {
  it("MP3 (with and without ID3), OGG and WAV are supported", () => {
    expect(farejarAudio(bytes("ID3"))).toBe("audio/mpeg");
    expect(farejarAudio(bytes([0xff, 0xfb]))).toBe("audio/mpeg");
    expect(farejarAudio(bytes("OggS"))).toBe("audio/ogg");
    expect(farejarAudio(bytes("RIFF", [0, 0, 0, 0], "WAVE"))).toBe("audio/wav");
  });

  it("image or text with .mp3 extension is rejected", () => {
    expect(farejarAudio(bytes([0x89], "PNG"))).toBeNull();
    expect(farejarAudio(bytes("hola"))).toBeNull();
  });
});
