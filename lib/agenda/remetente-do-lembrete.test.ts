import { describe, expect, it } from "vitest";
import {
  DEFAULT_CHANNEL_PROVIDER,
  CHANNEL_PROVIDER_META,
  CHANNEL_PROVIDER_SOCIAL,
  CHANNEL_PROVIDER_WACALLS,
} from "@/lib/channels/capabilities";
import { decidirRemetenteDoLembrete, type CanalDoLembrete } from "./remetente-do-lembrete";

const now = new Date("2026-10-09T15:00:00Z");
const channel = (id: string, patch: Partial<CanalDoLembrete> = {}): CanalDoLembrete => ({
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
    expect(decidirRemetenteDoLembrete(channels, "clinica", now).canal?.id).toBe("clinica");
  });
  it("two channels without a link prevent sending", () => {
    expect(decidirRemetenteDoLembrete([courses, clinic], null, now)).toEqual({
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
    expect(decidirRemetenteDoLembrete([channel("clinica", patch), courses], "clinica", now)).toEqual(
      { canal: null, motivo: "canal_indicado_indisponivel" },
    );
  });
  it("a missing specified channel never switches", () => {
    expect(decidirRemetenteDoLembrete([courses], "clinica", now).motivo).toBe(
      "canal_indicado_indisponivel",
    );
  });
  it("one eligible automatic channel preserves single-number organizations", () => {
    expect(
      decidirRemetenteDoLembrete(
        [clinic, channel("voz", { provider: CHANNEL_PROVIDER_WACALLS })],
        null,
        now,
      ).canal?.id,
    ).toBe("clinica");
  });
  it("a closed window on the specified channel does not authorize another sector's channel", () => {
    const closed = channel("clinica", { provider: CHANNEL_PROVIDER_META });
    expect(decidirRemetenteDoLembrete([closed, courses], "clinica", now).motivo).toBe(
      "canal_fora_da_janela_24h",
    );
    expect(decidirRemetenteDoLembrete([closed, courses], null, now).canal?.id).toBe("cursos");
  });
  it("the open window and 24h limit use the native rule", () => {
    const open = channel("clinica", {
      provider: CHANNEL_PROVIDER_META,
      lastInboundAt: "2026-10-08T15:00:01Z",
    });
    expect(decidirRemetenteDoLembrete([open], "clinica", now).canal?.id).toBe("clinica");
    expect(
      decidirRemetenteDoLembrete(
        [{ ...open, lastInboundAt: "2026-10-08T15:00:00Z" }],
        "clinica",
        now,
      ).motivo,
    ).toBe("canal_fora_da_janela_24h");
  });
  it("outside the window with ONE certain number, identifies it for an approved template", () => {
    const closed = channel("clinica", { provider: CHANNEL_PROVIDER_META });
    const outside = (r: ReturnType<typeof decidirRemetenteDoLembrete>) => (r.canal ? undefined : r.foraDaJanela);
    expect(decidirRemetenteDoLembrete([closed], "clinica", now).canal).toBeNull();
    expect(outside(decidirRemetenteDoLembrete([closed], "clinica", now))?.id).toBe("clinica");
    expect(outside(decidirRemetenteDoLembrete([closed], null, now))?.id).toBe("clinica");
    const other = channel("cursos", { provider: CHANNEL_PROVIDER_META });
    expect(outside(decidirRemetenteDoLembrete([closed, other], null, now))).toBeUndefined();
    expect(outside(decidirRemetenteDoLembrete([channel("clinica", { provider: CHANNEL_PROVIDER_META, status: "STOPPED" })], "clinica", now))).toBeUndefined();
  });
  it("outside the window, contact-channel preference (#2594) also selects the template number", () => {
    const official = channel("oficial", { provider: CHANNEL_PROVIDER_META });
    const social = channel("social", { provider: CHANNEL_PROVIDER_SOCIAL });
    const outside = (r: ReturnType<typeof decidirRemetenteDoLembrete>) => (r.canal ? undefined : r.foraDaJanela);
    expect(outside(decidirRemetenteDoLembrete([social, official], null, now, "+5511900000000"))?.id).toBe("oficial");
    expect(outside(decidirRemetenteDoLembrete([social, official], null, now))).toBeUndefined();
  });
  it("zero channels fails explicitly", () => {
    expect(decidirRemetenteDoLembrete([], null, now).motivo).toBe("sem_canal");
  });
});
