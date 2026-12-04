import { describe, expect, it } from "vitest";

import {
  PROVIDERS_DE_MENSAGEM,
  PROVIDERS_DE_TELEFONE,
  transportaMensagem,
} from "@/lib/channels/capabilities";

import { canalAceitaTextoLivreAgora } from "@/lib/channels/janela";

import { decidirRemetenteDoLembrete, type CanalDoLembrete } from "./remetente-do-lembrete";

const now = new Date("2026-10-29T12:00:00Z");
const tenMinutesAgo = new Date("2026-10-29T11:50:00Z").toISOString();

const DEVICE_ACCESS_PROVIDERS: readonly string[] = PROVIDERS_DE_TELEFONE;

const DEVICE_PROVIDER = PROVIDERS_DE_TELEFONE[0] as string;

const PROVIDER_SOCIAL = PROVIDERS_DE_MENSAGEM.find(
  (p) => !DEVICE_ACCESS_PROVIDERS.includes(p),
) as string;

function channel(id: string, provider: string): CanalDoLembrete {
  return {
    id,
    provider,
    status: "WORKING",
    archived_at: null,
    metadata: null,
    lastInboundAt: tenMinutesAgo,
  };
}

const fromPhone = channel("c-telefone", DEVICE_PROVIDER);
const social = channel("c-social", PROVIDER_SOCIAL);

describe("the reminder chooses the contact's channel (#2594)", () => {
  it("the matrix offers an eligible phone channel and an eligible social channel (scenario guard)", () => {
    expect(DEVICE_ACCESS_PROVIDERS).toContain(fromPhone.provider);
    expect(DEVICE_ACCESS_PROVIDERS).not.toContain(social.provider);
    expect(transportaMensagem(fromPhone.provider)).toBe(true);
    expect(transportaMensagem(social.provider)).toBe(true);
  });

  it("with a phone, chooses the phone channel (WhatsApp) even with eligible social", () => {
    const r = decidirRemetenteDoLembrete([social, fromPhone], null, now, "5541999999999");
    expect(r.canal?.id).toBe("c-telefone");
    expect(r.motivo).toBeNull();
  });

  it("without a phone, chooses the social channel", () => {
    const r = decidirRemetenteDoLembrete([fromPhone, social], null, now, null);
    expect(r.canal?.id).toBe("c-social");
  });

  it("without phone information, preserves the previous ambiguous behavior", () => {
    const r = decidirRemetenteDoLembrete([fromPhone, social], null, now);
    expect(r.canal).toBeNull();
    expect(r.motivo).toBe("remetente_ambiguo");
  });

  it("the specified link remains authoritative over preference", () => {
    const r = decidirRemetenteDoLembrete([social, fromPhone], "c-social", now, "5541999999999");
    expect(r.canal?.id).toBe("c-social");
  });

  it("preference only breaks ties among ELIGIBLE channels: an out-of-window phone channel does not silence eligible social", () => {
    const restricted = (PROVIDERS_DE_TELEFONE as readonly string[]).find(
      (p) => !canalAceitaTextoLivreAgora(p, null, now),
    ) as string;
    expect(restricted).toBeTruthy();
    const closed = { ...channel("c-telefone", restricted), lastInboundAt: null };
    const r = decidirRemetenteDoLembrete([closed, social], null, now, "5541999999999");
    expect(r.canal?.id).toBe("c-social");
  });

  it("a disabled phone channel does not silence eligible social", () => {
    const off = { ...fromPhone, metadata: { disabled: true } };
    const r = decidirRemetenteDoLembrete([off, social], null, now, "5541999999999");
    expect(r.canal?.id).toBe("c-social");
  });
});
