import { describe, expect, it } from "vitest";

import { otherSystemFeatures } from "@/lib/onboarding/o-que-mais-existe";
import { NAV_DESTINATIONS } from "@/lib/navigation/registry";

const PIECES = otherSystemFeatures();

describe("what more existe", () => {
  it("mostra the punhado, nãthe the 34 telas", () => {


    expect(PIECES.length).toBeGreaterThanOrEqual(4);
    expect(PIECES.length).toBeLessThanOrEqual(8);
  });

  it("every destino existe in the registro of navegaçãthe", () => {
    const hrefs = new Set(NAV_DESTINATIONS.map((d) => d.href as string));
    const orphans = PIECES.filter((p) => !hrefs.has(p.href));
    expect(orphans, "card apontando para uma tela que não existe mais").toEqual([]);
  });

  it("the descrições vêm of the registro — NEVER of the segunda redaçãthe", () => {


    const byHref = new Map(NAV_DESTINATIONS.map((d) => [d.href as string, d]));
    for (const p of PIECES) {
      expect(p.descricao, p.href).toBe(byHref.get(p.href)?.description);
      expect(p.label, p.href).toBe(byHref.get(p.href)?.label);
    }
  });

  it("each peçthe explica by that importa for quem acabou of montar the funcionário", () => {
    for (const p of PIECES) {
      expect(p.porQue.trim().length, p.href).toBeGreaterThan(30);
    }
  });

  it("apresenta the peçthe by the that ela FAZ, nãthe by the name técnico of the menu", () => {


    const technical = /^(inbox|kanban|follow-?ups?|alertas|radar|propostas)$/i;
    const raw = PIECES.filter((p) => technical.test(p.comoChamar.trim()));
    expect(raw.map((p) => p.comoChamar)).toEqual([]);
  });
});

describe("the tutorial of each peçthe", () => {
  it("every peçthe explica how funciona, in passos", () => {

    for (const p of PIECES) {
      expect(p.comoFunciona.length, p.href).toBeGreaterThanOrEqual(3);
      expect(p.comoFunciona.length, p.href).toBeLessThanOrEqual(6);
    }
  });

  it("the passos sãthe frases inteiras, nãthe rótulos", () => {
    for (const p of PIECES) {
      for (const step of p.comoFunciona) {
        expect(step.trim().length, `${p.href}: ${step}`).toBeGreaterThan(20);
      }
    }
  });

  it("the follow-up diz that the retorno for when the cliente responde", () => {
    const followup = PIECES.find((p) => p.href === "/app/ai/followups");
    expect(followup, "o tour precisa apresentar o follow-up").toBeTruthy();
    const text = followup!.comoFunciona.join(" ").toLowerCase();
    expect(text).toMatch(/if the client responds, the follow-up stops right away/);
    expect(text).toMatch(/if the client asks to stop/);
  });

  it("none passo usa name técnico", () => {
    const technical = /\b(enrollment|webhook|endpoint|trigger|payload|jsonb|prompt|token)\b/i;
    const dirty = PIECES.flatMap((p) => p.comoFunciona.filter((x) => technical.test(x)));
    expect(dirty).toEqual([]);
  });
});
