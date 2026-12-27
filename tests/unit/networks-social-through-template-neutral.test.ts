import { describe, expect, it, vi } from "vitest";

import { capabilitiesOf, MESSAGE_PROVIDERS } from "@/lib/channels/capabilities";
import { CONVERSATION_CHANNELS } from "@/lib/channels/conversation-channels";
import type { ChannelAdapter, OutboundEnvelope } from "@/lib/channels/types";
import {
  portAdapter,
  PortWithoutCredentialError,
  PortWithoutTransportError,
} from "@/lib/channels/social/entry-point-adaptador";
import { inboxSupported, SOCIAL_NETWORKS, SOCIAL_PROVIDER } from "@/lib/channels/social/catalog";
import {
  missingRequirements,
  SOCIAL_PORTS,
  networkPort,
  portAvailable,
  networkPorts,
} from "@/lib/channels/social/entry-point";

import { namesProvider } from "../../scripts/lint-channels.pattern";

async function refusalOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error("o envio foi aceito sem credencial — devia ter recusado");
}

const ENVELOPE: OutboundEnvelope = {
  organizationId: "org-teste",
  sessionRef: "conta-1",
  to: "provider-thread",
  kind: "text",
  body: "olá",
};

describe("the catalog declares Instagram by the neutral model", () => {
  it("Instagram has both ports, and the direct one is preferred", () => {
    const portas = networkPorts("instagram");
    expect(portas.map((p) => p.id)).toEqual(["direta", "intermediada"]);


    expect(networkPort("instagram").id).toBe("direta");
  });

  it("the direct port is declared NO transport — this is what stops #965", () => {
    const direct = SOCIAL_PORTS.direta;
    expect(direct.implementada).toBe(false);


    expect(direct.providerNoBanco).toBeNull();


    expect(portAvailable("instagram")?.id).toBe("intermediada");
  });

  it("the intermediate port is the one that already exists, and is the one that records the column", () => {
    expect(SOCIAL_PORTS.intermediada.implementada).toBe(true);
    expect(SOCIAL_PORTS.intermediada.providerNoBanco).toBe(SOCIAL_PROVIDER);
  });

  it("unknown network fails loud instead of returning empty list", () => {
    expect(() => networkPorts("orkut")).toThrow(/rede_social_desconhecida: orkut/);
    expect(() => networkPort("instagram", "satelite" as never)).toThrow(
      /porta_nao_declarada: instagram\/satelite/,
    );
  });

  it("every network in the catalog declares at least one port", () => {
    for (const network of SOCIAL_NETWORKS) {
      expect(network.portas.length, `${network.id} não declarou porta`).toBeGreaterThan(0);
    }
  });
});

describe("CONTROL: channels that already existed continue to be declared", () => {
  it("the fifteen networks in the catalog are still there, with the same service", () => {


    expect(SOCIAL_NETWORKS.map((r) => r.id)).toEqual([
      "instagram",
      "facebook",
      "linkedin",
      "twitter",
      "tiktok",
      "youtube",
      "threads",
      "reddit",
      "pinterest",
      "bluesky",
      "googlebusiness",
      "telegram",
      "snapchat",
      "discord",
      "slack",
    ]);
    expect(SOCIAL_NETWORKS.filter((r) => r.inbox).map((r) => r.id)).toEqual([
      "instagram",
      "facebook",
    ]);


    expect(inboxSupported("googlebusiness")).toBe(false);
    expect(inboxSupported("telegram")).toBe(false);
  });

  it("conversation channel vocabulary has not changed", () => {
    expect([...CONVERSATION_CHANNELS]).toEqual(["whatsapp", "telegram", "instagram", "facebook"]);
  });

  it("the capabilities matrix continues to respond to all message channels", () => {
    expect([...MESSAGE_PROVIDERS]).toEqual([
      "waha",
      "meta_cloud",
      "zernio",
      "zernio_social",
      "datafy",


      "telegram",
    ]);
    for (const provider of MESSAGE_PROVIDERS) {
      const caps = capabilitiesOf(provider);
      expect(caps, `${provider} sem capabilities`).toBeTruthy();
    }


    expect(capabilitiesOf("zernio_social")).toMatchObject({
      freeformOutsideWindow: false,
      requiresTemplates: false,
      groups: "none",
    });
  });
});

describe("the adapter for a port without credentials fails saying what is missing", () => {
  it("no token, refuses with the named NETWORK and requirement — and does not touch the network", async () => {
    const sent: OutboundEnvelope[] = [];
    const transport: ChannelAdapter = {
      provider: SOCIAL_PROVIDER,
      resolveRecipient: () => "provider-thread",
      isConfigured: () => true,
      codes: { notConfigured: "x", sendFailed: "y", unknownError: "z" },
      async send(envelope) {
        sent.push(envelope);
        return { externalId: "nunca-devia-chegar-aqui" };
      },
    };

    const adapter = portAdapter({
      plataforma: "instagram",
      porta: "intermediada",
      credencial: { conta: "conta-1", token: null },
      transporte: transport,
    });

    await expect(adapter.send(ENVELOPE)).rejects.toThrow(PortWithoutCredentialError);
    await expect(adapter.send(ENVELOPE)).rejects.toThrow(
      "Instagram: the account's credential (access token) is missing to send through partner connection. Reconnect the account in Social networks.",
    );
    expect(sent).toHaveLength(0);
  });

  it("without account and without token, say the TWO missing things, in the order of the door", async () => {
    const adapter = portAdapter({
      plataforma: "instagram",
      porta: "intermediada",
      credencial: null,
    });
    const error = await refusalOf(adapter.send(ENVELOPE));
    expect(error).toBeInstanceOf(PortWithoutCredentialError);
    expect((error as PortWithoutCredentialError).falta).toEqual(["credencial_da_conta"]);
    expect(error.message).toContain("Instagram");
    expect(error.message).toContain("the account's credential (access token)");
  });

  it("refusal does not name supplier — measured by the invariant 1 fence itself", async () => {
    const adapter = portAdapter({
      plataforma: "instagram",
      porta: "intermediada",
      credencial: { conta: null, token: null },
    });
    const error = await refusalOf(adapter.send(ENVELOPE));
    expect(namesProvider(error.message)).toBe(false);
    expect(error.message).not.toMatch(/zernio|waha|meta_cloud/i);
  });

  it("codes are also neutral: `codes` cannot name who operates the door", () => {
    const adapter = portAdapter({
      plataforma: "instagram",
      porta: "intermediada",
      credencial: { conta: "conta-1", token: "tok" },
    });
    for (const code of Object.values(adapter.codes)) {
      expect(namesProvider(code), `${code} nomeia fornecedor`).toBe(false);
    }
    expect(adapter.codes.notConfigured).toBe("porta_sem_credencial");
  });

  it("`isConfigured` responds `true` even without credentials: the one who gives up is the send", async () => {
    const adapter = portAdapter({
      plataforma: "instagram",
      porta: "intermediada",
      credencial: { conta: "conta-1", token: null },
    });
    expect(adapter.isConfigured()).toBe(true);
    await expect(adapter.send(ENVELOPE)).rejects.toThrow(PortWithoutCredentialError);
  });

  it("with credential and transport, delegates — and returns the transport ID", async () => {
    const send = vi.fn(async () => ({ externalId: "id-do-transporte" }));
    const adapter = portAdapter({
      plataforma: "instagram",
      porta: "intermediada",
      credencial: { conta: "conta-1", token: "tok" },
      transporte: {
        provider: SOCIAL_PROVIDER,
        resolveRecipient: () => "provider-thread",
        isConfigured: () => true,
        codes: { notConfigured: "x", sendFailed: "y", unknownError: "z" },
        send: send,
      },
    });
    await expect(adapter.send(ENVELOPE)).resolves.toEqual({ externalId: "id-do-transporte" });
    expect(send).toHaveBeenCalledOnce();
  });

  it("with credential and WITHOUT transportation, refuses saying that transportation is missing", async () => {
    const adapter = portAdapter({
      plataforma: "instagram",
      porta: "intermediada",
      credencial: { conta: "conta-1", token: "tok" },
    });
    await expect(adapter.send(ENVELOPE)).rejects.toThrow(PortWithoutTransportError);
  });

  it("the direct port does not become an adapter: there is no value in the CHECK of `channel_sessions.provider`", () => {
    expect(() =>
      portAdapter({
        plataforma: "instagram",
        porta: "direta",
        credencial: { conta: "conta-1", token: "tok" },
      }),
    ).toThrow(PortWithoutTransportError);
    expect(() =>
      portAdapter({ plataforma: "instagram", porta: "direta", credencial: null }),
    ).toThrow(/direct connection doesn't have a value in channel_sessions\.provider yet/);
  });

  it("network without any tokens: `exigenciasEmFalta` returns EVERYTHING the port requires", () => {
    expect(missingRequirements(SOCIAL_PORTS.direta, null)).toEqual([
      "conta_autorizada",
      "credencial_da_conta",
    ]);
    expect(missingRequirements(SOCIAL_PORTS.intermediada, { conta: "c", token: "t" })).toEqual([]);


    expect(missingRequirements(SOCIAL_PORTS.intermediada, { conta: "c", token: "   " })).toEqual([
      "credencial_da_conta",
    ]);
  });
});
