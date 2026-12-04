import { describe, expect, it } from "vitest";

import { ajusteDeRolagem, caixaInteiraNoRecorte, type Caixa } from "../e2e/helpers/recorte-do-alvo";


const CROP: Caixa = { top: 128, bottom: 782 };


const BOX_CUT: Caixa = { top: 114, bottom: 158 };


const SLACK_OF_CONTROLS = 8;

describe("touch target cutout", () => {
  it("the box cut at 14px is NOT entire in the cutout", () => {


    expect(caixaInteiraNoRecorte(BOX_CUT, CROP)).toBe(false);
    expect(caixaInteiraNoRecorte({ top: 128, bottom: 172 }, CROP)).toBe(true);
  });

  it("the adjustment raises the panel only what is missing, and the fitting is then complete", () => {
    const adjustment = ajusteDeRolagem(BOX_CUT, CROP, SLACK_OF_CONTROLS);



    expect(adjustment).toBe(-22);
    expect(adjustment).toBeLessThan(0);

    const encaixada: Caixa = { top: BOX_CUT.top - adjustment, bottom: BOX_CUT.bottom - adjustment };
    expect(encaixada).toEqual({ top: 136, bottom: 180 });
    expect(caixaInteiraNoRecorte(encaixada, CROP)).toBe(true);

    expect(encaixada.top - SLACK_OF_CONTROLS).toBeGreaterThanOrEqual(CROP.top);
  });

  it("box that is already whole is not moved", () => {
    const entire: Caixa = { top: 200, bottom: 244 };
    expect(ajusteDeRolagem(entire, CROP, SLACK_OF_CONTROLS)).toBe(0);
    expect(caixaInteiraNoRecorte(entire, CROP)).toBe(true);
  });

  it("box cut at the bottom lowers the contents, and does not rise", () => {
    const cutBelow: Caixa = { top: 760, bottom: 804 };
    const adjustment = ajusteDeRolagem(cutBelow, CROP, 0);
    expect(adjustment).toBe(22);
    expect(caixaInteiraNoRecorte({ top: 760 - adjustment, bottom: 804 - adjustment }, CROP)).toBe(true);
  });

  it("the adjustment is fixed point: applied once, the second pass returns 0", () => {
    const boxes: Caixa[] = [BOX_CUT, { top: 760, bottom: 804 }, { top: 200, bottom: 244 }];
    for (const box of boxes) {
      const adjustment = ajusteDeRolagem(box, CROP, SLACK_OF_CONTROLS);
      const after: Caixa = { top: box.top - adjustment, bottom: box.bottom - adjustment };
      expect(ajusteDeRolagem(after, CROP, SLACK_OF_CONTROLS), `oscilou em ${JSON.stringify(box)}`).toBe(0);
      expect(caixaInteiraNoRecorte(after, CROP)).toBe(true);
    }
  });

  it("taller box that the cutout disproves instead of pretending to fit", () => {


    const cropBottom: Caixa = { top: 128, bottom: 158 };
    const target: Caixa = { top: 114, bottom: 158 };
    const adjustment = ajusteDeRolagem(target, cropBottom, SLACK_OF_CONTROLS);
    expect(caixaInteiraNoRecorte({ top: target.top - adjustment, bottom: target.bottom - adjustment }, cropBottom)).toBe(false);
  });
});
