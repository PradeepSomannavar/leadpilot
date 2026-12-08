import { describe, expect, it } from "vitest";

import {
  EMAIL_CAMPAIGN_CHANNEL,
  channelHasBanRisk,
  channelCampaignMode,
} from "./capabilities";

describe("Channel campaign mode", () => {
  it("QR sends free text; direct official and partner channels send approved templates", () => {
    expect(channelCampaignMode("waha")).toBe("text");
    expect(channelCampaignMode("meta_cloud")).toBe("template");
    expect(channelCampaignMode("zernio")).toBe("template");
  });

  it("Email is a campaign MODE: subject + body without a number (#3441)", () => {
    expect(channelCampaignMode(EMAIL_CAMPAIGN_CHANNEL)).toBe("email");
  });

  it("Social networks cannot campaign; unknown providers do not crash the screen", () => {
    expect(channelCampaignMode("zernio_social")).toBeNull();
    expect(channelCampaignMode("um_provider_do_futuro")).toBeNull();
    expect(channelCampaignMode(null)).toBeNull();
  });

  it("The bot (#3440) writes free conversation text but still cannot campaign", () => {
    expect(channelCampaignMode("telegram")).toBeNull();
  });
});

describe("Channel ban risk", () => {
  it("Only QR enables warming and anti-ban limits; unknown channels err toward slower sending", () => {
    expect(channelHasBanRisk("waha")).toBe(true);
    expect(channelHasBanRisk("meta_cloud")).toBe(false);
    expect(channelHasBanRisk("zernio")).toBe(false);
    expect(channelHasBanRisk("um_provider_do_futuro")).toBe(true);
  });
});
