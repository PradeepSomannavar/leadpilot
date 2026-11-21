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

type ProviderNaoVarrido = Exclude<ProviderDeMensagem, (typeof PROVIDERS)[number]>;
const _todoProviderEstaNaLista: ProviderNaoVarrido extends never ? true : never = true;
void _todoProviderEstaNaLista;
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

describe("matriz capability × provider é exaustiva", () => {
  it("todo provider declara TODA capability", () => {
    for (const p of PROVIDERS) {
      for (const c of CAPABILITIES) {
        expect(CHANNEL_CAPABILITIES[p], `${p} não declara ${c}`).toHaveProperty(c);
      }
    }
  });

  it("nenhuma capability é declarada sem estar na lista (código morto)", () => {
    for (const p of PROVIDERS) {
      for (const key of Object.keys(CHANNEL_CAPABILITIES[p])) {
        expect(CAPABILITIES as readonly string[]).toContain(key);
      }
    }
  });

  it("resolução é fail-closed — provider desconhecido lança", () => {
    expect(() => capabilitiesOf("desconhecido" as ChannelProvider)).toThrow(/unknown_channel_provider/);
  });

  it("chamada de voz não responde a pergunta de canal de mensagem", () => {
    expect(() => capabilitiesOf("wacalls" as ChannelProvider)).toThrow(/unknown_channel_provider/);
    expect(transportaMensagem("wacalls")).toBe(false);
    for (const p of PROVIDERS) expect(transportaMensagem(p)).toBe(true);
    // Provider mais novo que este código (clone que atualizou o schema antes da
    // imagem) também não serve para mandar recado.
    expect(transportaMensagem("desconhecido")).toBe(false);
    expect(transportaMensagem(null)).toBe(false);
  });

  it("as duas famílias de restrição são mutuamente exclusivas por provider", () => {
    for (const p of PROVIDERS) {
      const c = CHANNEL_CAPABILITIES[p];
      expect(c.banRisk && c.requiresTemplates, `${p} declara as duas famílias`).toBe(false);
    }
  });

  it("reportaConversao é verdadeira EXATAMENTE onde o adapter implementa reportConversion", () => {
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
