import { describe, expect, it } from "vitest";

import { mirrorRejectedNotice, type MirrorReason } from "@/lib/agent-engine/edge/crm/move-lead-stage";
import { isStageNotice, stageNoticeTitle } from "@/lib/leads/aviso-de-etapa";
import { IDIOMAS } from "@/lib/i18n/idiomas";
import { sniffAudio, noticeSound, newSounds } from "@/lib/notifications/sons-da-org";

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)).concat(Array(16).fill(0)));

const noticeOfStage = (idioma: (typeof IDIOMAS)[number]) => ({
  kind: "other",
  ref_kind: "lead",
  title: stageNoticeTitle("Pedido confirmado", idioma),
});

describe("what sound does each warning ask for", () => {
  it("person request → person sound; business in stage warning → stage sound", () => {
    expect(noticeSound({ kind: "handoff", ref_kind: "conversation" })).toBe("pessoa");
    expect(noticeSound(noticeOfStage("en"))).toBe("venda");
    expect(noticeSound({ kind: "job_dead", ref_kind: "conversation" })).toBeNull();
    expect(noticeSound({ kind: "other", ref_kind: "channel_session" })).toBeNull();
  });

  it("the step warning is recognized in every language served", () => {
    expect(IDIOMAS.length).toBeGreaterThan(0);
    for (const idioma of IDIOMAS) {
      expect(isStageNotice(noticeOfStage(idioma)), idioma).toBe(true);
      expect(noticeSound(noticeOfStage(idioma)), idioma).toBe("venda");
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
      const notice = mirrorRejectedNotice({ motivo: reason, detalhe: "detalhe", etapaDeDestino: "Pedido confirmado" });
      if (!notice) continue;
      medidos += 1;
      const item = { kind: "other", ref_kind: "lead", title: notice.title };
      expect(isStageNotice(item), notice.title).toBe(false);
      expect(noticeSound(item), notice.title).toBeNull();
    }

    expect(medidos).toBeGreaterThanOrEqual(3);
  });

  it("`other` + business without stage notice title does not touch anything", () => {
    expect(noticeSound({ kind: "other", ref_kind: "lead", title: "Outro aviso qualquer" })).toBeNull();
    expect(noticeSound({ kind: "other", ref_kind: "lead" })).toBeNull();
  });

  it("AI without balance at provider → person sound (responses stop until someone recharges)", () => {
    expect(noticeSound({ kind: "other", ref_kind: "ai_provider_credential" })).toBe("pessoa");
  });

  it("proposal drafted by AI → person sound (only one person reviews and sends)", () => {
    expect(noticeSound({ kind: "proposta_pronta_para_revisao", ref_kind: "proposal" })).toBe("pessoa");


    expect(noticeSound({ kind: "proposta_travada", ref_kind: "proposal" })).toBeNull();
  });

  it("the new proposal among the sounds that play — and a warning already seen does not repeat", () => {
    const seen = new Set(["a"]);
    expect(
      newSounds(seen, [
        { id: "a", kind: "proposta_pronta_para_revisao", ref_kind: "proposal" },
        { id: "p1", kind: "proposta_pronta_para_revisao", ref_kind: "proposal" },
      ]),
    ).toEqual(["pessoa"]);
  });

  it("opening the page with old warnings doesn't touch anything", () => {
    expect(newSounds(null, [{ id: "a", kind: "handoff", ref_kind: null }])).toEqual([]);
  });

});

describe("the file type comes from the bytes", () => {
  it("MP3 (with and without ID3), OGG and WAV are supported", () => {
    expect(sniffAudio(bytes("ID3"))).toBe("audio/mpeg");
    expect(sniffAudio(bytes([0xff, 0xfb]))).toBe("audio/mpeg");
    expect(sniffAudio(bytes("OggS"))).toBe("audio/ogg");
    expect(sniffAudio(bytes("RIFF", [0, 0, 0, 0], "WAVE"))).toBe("audio/wav");
  });

  it("image or text with .mp3 extension is rejected", () => {
    expect(sniffAudio(bytes([0x89], "PNG"))).toBeNull();
    expect(sniffAudio(bytes("hola"))).toBeNull();
  });
});
