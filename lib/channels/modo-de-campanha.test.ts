import { describe, expect, it } from "vitest";

import {
  CANAL_DE_CAMPANHA_EMAIL,
  canalTemRiscoDeBanimento,
  modoDeCampanhaDoCanal,
} from "./capabilities";

describe("Channel campaign mode", () => {
  it("QR sends free text; direct official and partner channels send approved templates", () => {
    expect(modoDeCampanhaDoCanal("waha")).toBe("text");
    expect(modoDeCampanhaDoCanal("meta_cloud")).toBe("template");
    expect(modoDeCampanhaDoCanal("zernio")).toBe("template");
  });

  it("Email is a campaign MODE: subject + body without a number (#3441)", () => {
    expect(modoDeCampanhaDoCanal(CANAL_DE_CAMPANHA_EMAIL)).toBe("email");
  });

  it("Social networks cannot campaign; unknown providers do not crash the screen", () => {
    expect(modoDeCampanhaDoCanal("zernio_social")).toBeNull();
    expect(modoDeCampanhaDoCanal("um_provider_do_futuro")).toBeNull();
    expect(modoDeCampanhaDoCanal(null)).toBeNull();
  });

  it("The bot (#3440) writes free conversation text but still cannot campaign", () => {
    expect(modoDeCampanhaDoCanal("telegram")).toBeNull();
  });
});

describe("Channel ban risk", () => {
  it("Only QR enables warming and anti-ban limits; unknown channels err toward slower sending", () => {
    expect(canalTemRiscoDeBanimento("waha")).toBe(true);
    expect(canalTemRiscoDeBanimento("meta_cloud")).toBe(false);
    expect(canalTemRiscoDeBanimento("zernio")).toBe(false);
    expect(canalTemRiscoDeBanimento("um_provider_do_futuro")).toBe(true);
  });
});
