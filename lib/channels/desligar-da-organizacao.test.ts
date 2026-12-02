import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/waha/client", () => ({ getWahaClient: () => null }));
vi.mock("@/lib/webhooks/secrets", () => ({ decryptWebhookSecret: vi.fn() }));
vi.mock("@/lib/channels/meta/webhook-override", () => ({ desfazerWebhookDoNumero: vi.fn() }));

import { inventarioDaLapide } from "./desligar-da-organizacao";

const row = (over: Record<string, unknown>) => ({
  id: "c",
  provider: "waha",
  waha_session_name: null,
  meta_phone_number_id: null,
  wacalls_session_id: null,
  archived_at: null,
  ...over,
});

describe("Tombstone inventory", () => {
  it("A QR session keeps its session name and becomes disconnectable again", () => {
    const inv = inventarioDaLapide([row({ id: "qr", waha_session_name: "s-1" })]);
    expect(inv.canais).toEqual([{ id: "qr", provider: "waha", wahaSessionName: "s-1", meta: null }]);
  });

  it("Official number: phone_number_id remains, token does not and is recorded as lost credentials", () => {
    const inv = inventarioDaLapide([row({ id: "of", provider: "meta_cloud", meta_phone_number_id: "1555" })]);
    expect(inv.canais[0]!.meta).toEqual({
      phoneNumberId: "1555",
      token: null,
      motivo: "credencial_perdida_na_interrupcao",
    });
  });

  it("Voice: uses the unarchived voice session; archived sessions do not count", () => {
    expect(
      inventarioDaLapide([
        row({ id: "v-velha", provider: "wacalls", wacalls_session_id: "voz-velha", archived_at: "2026-01-01" }),
        row({ id: "v", provider: "wacalls", wacalls_session_id: "voz-atual" }),
      ]).sessaoDeVoz,
    ).toBe("voz-atual");
    expect(
      inventarioDaLapide([row({ provider: "wacalls", wacalls_session_id: "x", archived_at: "2026-01-01" })])
        .sessaoDeVoz,
    ).toBeNull();
  });
});
