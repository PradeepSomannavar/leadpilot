import { describe, expect, it } from "vitest";
import { getAdapter } from "@/lib/channels";
import {
  CHANNEL_CAPABILITIES,
  capabilitiesOf,
  transportaMensagem,
  type ChannelProvider,
  type ProviderDeMensagem,
} from "@/lib/channels/capabilities";

const PROVIDERS = ["waha", "meta_cloud", "zernio", "zernio_social", "datafy", "telegram"] as const satisfies readonly ProviderDeMensagem[];

type ProviderNotVarrido = Exclude<ProviderDeMensagem, (typeof PROVIDERS)[number]>;
const all_Provider_is_in_list: ProviderNotVarrido extends never ? true : never = true;
void all_Provider_is_in_list;
const CAPABILITIES = [
  "freeformOutsideWindow",
  "requiresTemplates",
  "canManageTemplates",
  "banRisk",
  "minIntervalMs",
  "voiceNote",
  "groups",
  "costPerMessage",
  "alteraMensagemEnviada",
  "podeReagir",
  "transmissao",
  "phonebook",
  "statusUpdates",
  "reportaConversao",
] as const;

describe("capability × provider matrix is exhaustive", () => {
  it("every provider declares EVERY capability", () => {
    for (const p of PROVIDERS) {
      for (const c of CAPABILITIES) {
        expect(CHANNEL_CAPABILITIES[p], `${p} não declara ${c}`).toHaveProperty(c);
      }
    }
  });

  it("no capability is declared without being in the list (dead code)", () => {
    for (const p of PROVIDERS) {
      for (const key of Object.keys(CHANNEL_CAPABILITIES[p])) {
        expect(CAPABILITIES as readonly string[]).toContain(key);
      }
    }
  });

  it("resolution is fail-closed — unknown provider launches", () => {
    expect(() => capabilitiesOf("desconhecido" as ChannelProvider)).toThrow(/unknown_channel_provider/);
  });

  it("voice call does not respond to message channel question", () => {
    expect(() => capabilitiesOf("wacalls" as ChannelProvider)).toThrow(/unknown_channel_provider/);
    expect(transportaMensagem("wacalls")).toBe(false);
    for (const p of PROVIDERS) expect(transportaMensagem(p)).toBe(true);


    expect(transportaMensagem("desconhecido")).toBe(false);
    expect(transportaMensagem(null)).toBe(false);
  });

  it("the two restriction families are mutually exclusive per provider", () => {
    for (const p of PROVIDERS) {
      const c = CHANNEL_CAPABILITIES[p];
      expect(c.banRisk && c.requiresTemplates, `${p} declara as duas famílias`).toBe(false);
    }
  });

  it("reportConversao is true EXACTLY where the adapter implements reportConversion", () => {
    for (const p of PROVIDERS) {
      expect(
        typeof getAdapter(p).reportConversion === "function",
        `${p}: matriz e adapter discordam sobre reportConversion`,
      ).toBe(CHANNEL_CAPABILITIES[p].reportaConversao);
    }
    expect(CHANNEL_CAPABILITIES.zernio.reportaConversao).toBe(true);
    expect(CHANNEL_CAPABILITIES.waha.reportaConversao).toBe(false);
  });
});
