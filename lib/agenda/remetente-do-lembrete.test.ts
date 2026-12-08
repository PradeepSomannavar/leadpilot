import { describe, expect, it } from "vitest";
import {
  DEFAULT_CHANNEL_PROVIDER,
  CHANNEL_PROVIDER_META,
  CHANNEL_PROVIDER_SOCIAL,
  CHANNEL_PROVIDER_WACALLS,
} from "@/lib/channels/capabilities";
import { decideReminderSender, type ReminderChannel } from "./remetente-do-lembrete";

const now = new Date("2026-10-09T15:00:00Z");
const channel = (id: string, patch: Partial<ReminderChannel> = {}): ReminderChannel => ({
  id,
  provider: DEFAULT_CHANNEL_PROVIDER,
  status: "WORKING",
  archived_at: null,
  lastInboundAt: null,
  ...patch,
});
const clinic = channel("clinica");
const courses = channel("cursos");
describe("reservation sender, independent of database ordering", () => {
  it.each([
    [clinic, courses],
    [courses, clinic],
  ])("the specified channel wins with list %j", (...channels) => {
    expect(decideReminderSender(channels, "clinica", now).canal?.id).toBe("clinica");
  });
  it("two channels without a link prevent sending", () => {
    expect(decideReminderSender([courses, clinic], null, now)).toEqual({
      canal: null,
      motivo: "remetente_ambiguo",
    });
  });
  it.each([
    { status: "STOPPED" },
    { archived_at: "2026-10-01T00:00:00Z" },
    { metadata: { disabled: true } },
    { provider: CHANNEL_PROVIDER_WACALLS },
    { provider: "desconhecido" },
  ])("unavailable specified channel %j never switches to another", (patch) => {
    expect(decideReminderSender([channel("clinica", patch), courses], "clinica", now)).toEqual(
      { canal: null, motivo: "canal_indicado_indisponivel" },
    );
  });
  it("a missing specified channel never switches", () => {
    expect(decideReminderSender([courses], "clinica", now).motivo).toBe(
      "canal_indicado_indisponivel",
    );
  });
  it("one eligible automatic channel preserves single-number organizations", () => {
    expect(
      decideReminderSender(
        [clinic, channel("voz", { provider: CHANNEL_PROVIDER_WACALLS })],
        null,
        now,
      ).canal?.id,
    ).toBe("clinica");
  });
  it("a closed window on the specified channel does not authorize another sector's channel", () => {
    const closed = channel("clinica", { provider: CHANNEL_PROVIDER_META });
    expect(decideReminderSender([closed, courses], "clinica", now).motivo).toBe(
      "canal_fora_da_janela_24h",
    );
    expect(decideReminderSender([closed, courses], null, now).canal?.id).toBe("cursos");
  });
  it("the open window and 24h limit use the native rule", () => {
    const open = channel("clinica", {
      provider: CHANNEL_PROVIDER_META,
      lastInboundAt: "2026-10-08T15:00:01Z",
    });
    expect(decideReminderSender([open], "clinica", now).canal?.id).toBe("clinica");
    expect(
      decideReminderSender(
        [{ ...open, lastInboundAt: "2026-10-08T15:00:00Z" }],
        "clinica",
        now,
      ).motivo,
    ).toBe("canal_fora_da_janela_24h");
  });
  it("outside the window with ONE certain number, identifies it for an approved template", () => {
    const closed = channel("clinica", { provider: CHANNEL_PROVIDER_META });
    const outside = (r: ReturnType<typeof decideReminderSender>) => (r.canal ? undefined : r.foraDaJanela);
    expect(decideReminderSender([closed], "clinica", now).canal).toBeNull();
    expect(outside(decideReminderSender([closed], "clinica", now))?.id).toBe("clinica");
    expect(outside(decideReminderSender([closed], null, now))?.id).toBe("clinica");
    const other = channel("cursos", { provider: CHANNEL_PROVIDER_META });
    expect(outside(decideReminderSender([closed, other], null, now))).toBeUndefined();
    expect(outside(decideReminderSender([channel("clinica", { provider: CHANNEL_PROVIDER_META, status: "STOPPED" })], "clinica", now))).toBeUndefined();
  });
  it("outside the window, contact-channel preference (#2594) also selects the template number", () => {
    const official = channel("oficial", { provider: CHANNEL_PROVIDER_META });
    const social = channel("social", { provider: CHANNEL_PROVIDER_SOCIAL });
    const outside = (r: ReturnType<typeof decideReminderSender>) => (r.canal ? undefined : r.foraDaJanela);
    expect(outside(decideReminderSender([social, official], null, now, "+5511900000000"))?.id).toBe("oficial");
    expect(outside(decideReminderSender([social, official], null, now))).toBeUndefined();
  });
  it("zero channels fails explicitly", () => {
    expect(decideReminderSender([], null, now).motivo).toBe("sem_canal");
  });
});
