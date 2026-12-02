// lib/grupos/servico.test.ts
import { describe, expect, it, vi } from "vitest";

import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels/capabilities";
import { logger } from "@/lib/logger";

import {
  alternarGrupo,
  definirIaDoGrupo,
  GrupoError,
  listarGruposDoNumero,
  type DepsDeGrupos,
} from "./servico";

const ORG = "11111111-1111-4111-8111-111111111111";
const SESS = "22222222-2222-4222-8222-222222222222";
const G_1 = "1@g.us";
const G_2 = "2@g.us";
const G_3_ORPHAN = "3@g.us";

function deps(
  opts: {
    ligados?: string[];
    capability?: "full" | "none";
    confirma?: boolean;

    iaLiberado?: string[];
  } = {},
) {
  const rows = new Map<
    string,
    {
      group_chat_id: string;
      subject: string | null;
      enabled: boolean;
      enabled_at: string | null;
      ia_responde: boolean;
    }
  >();
  for (const g of opts.ligados ?? []) {
    rows.set(g, {
      group_chat_id: g,
      subject: null,
      enabled: true,
      enabled_at: "2026-09-23T00:00:00.000Z",
      ia_responde: (opts.iaLiberado ?? []).includes(g),
    });
  }
  const d: DepsDeGrupos & { setGroupIntake: ReturnType<typeof vi.fn>; audit: ReturnType<typeof vi.fn> } = {
    db: {
      lerSessao: vi.fn(async () => ({
        provider: DEFAULT_CHANNEL_PROVIDER,
        sessionRef: "s1",
        groupsCapability: opts.capability ?? "full",
      })),
      listarLinhas: vi.fn(async () => [...rows.values()]),
      contarLigados: vi.fn(async () => [...rows.values()].filter((l) => l.enabled).length),
      gravarLinha: vi.fn(async (_o, _s, row) => {


        const previous = rows.get(row.group_chat_id);
        rows.set(row.group_chat_id, { ...row, ia_responde: previous?.ia_responde ?? false });
        return { id: "row-" + row.group_chat_id };
      }),
      definirIa: vi.fn(async (_o, _s, chatId, value) => {
        const l = rows.get(chatId);


        if (!l || !l.enabled) return null;
        rows.set(chatId, { ...l, ia_responde: value });
        return { id: "row-" + chatId };
      }),
    },
    listGroups: vi.fn(async () => [
      { chatId: G_1, subject: "Cliente A" },
      { chatId: G_2, subject: "Família" },
    ]),
    setGroupIntake: vi.fn(async () => opts.confirma ?? true),
    audit: vi.fn(async () => {}),
    agora: () => new Date("2026-09-23T12:00:00.000Z"),
  };
  return d;
}
const base = { organizationId: ORG, channelSessionId: SESS, subject: "Cliente A", actorUserId: "u1", requestId: "r1" };

describe("listarGruposDoNumero", () => {
  it("merges WhatsApp groups with stored state, disabled by default", async () => {
    const r = await listarGruposDoNumero(deps({ ligados: [G_1] }), { organizationId: ORG, channelSessionId: SESS });
    expect(r).toEqual([
      { chatId: G_1, subject: "Cliente A", enabled: true, enabledAt: "2026-09-23T00:00:00.000Z", presente: true, iaResponde: false },
      { chatId: G_2, subject: "Família", enabled: false, enabledAt: null, presente: true, iaResponde: false },
    ]);
  });
  it("#2729: every group includes AI key, DISABLED by default", async () => {
    const r = await listarGruposDoNumero(deps({ ligados: [G_1], iaLiberado: [G_1] }), {
      organizationId: ORG,
      channelSessionId: SESS,
    });
    expect(r.map((g) => [g.chatId, g.iaResponde])).toEqual([
      [G_1, true],
      [G_2, false],
    ]);
  });
  it("rejects channels lacking group capability", async () => {
    await expect(listarGruposDoNumero(deps({ capability: "none" }), { organizationId: ORG, channelSessionId: SESS }))
      .rejects.toMatchObject({ code: "canal_sem_grupos" });
  });
  it("enabled groups the number left remain present=false for deactivation", async () => {
    const r = await listarGruposDoNumero(deps({ ligados: [G_1, G_3_ORPHAN] }), {
      organizationId: ORG,
      channelSessionId: SESS,
    });
    expect(r).toContainEqual({
      chatId: G_3_ORPHAN,
      subject: null,
      enabled: true,
      enabledAt: "2026-09-23T00:00:00.000Z",
      presente: false,
      iaResponde: false,
    });
  });
  it("disabled departed groups disappear; nothing to deactivate", async () => {
    const r = await listarGruposDoNumero(deps(), { organizationId: ORG, channelSessionId: SESS });
    expect(r).toHaveLength(2);
  });
});

describe("alternarGrupo", () => {
  it("enabling FIRST group enables WhatsApp intake, persists and audits", async () => {
    const d = deps();
    await expect(alternarGrupo(d, { ...base, groupChatId: G_1, ligar: true })).resolves.toEqual({ enabled: true });
    expect(d.setGroupIntake).toHaveBeenCalledWith(expect.anything(), "s1", true);
    expect(d.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "channel.group_enabled", organizationId: ORG, actorUserId: "u1" }),
    );
  });
  it("I1: SECOND groups also verify filter, repairing recreated-session drift", async () => {
    const d = deps({ ligados: [G_2] });
    await alternarGrupo(d, { ...base, groupChatId: G_1, ligar: true });
    expect(d.setGroupIntake).toHaveBeenCalledWith(expect.anything(), "s1", true);
  });
  it("I1: unconfirmed intake filters prevent enabling new groups", async () => {
    const d = deps({ ligados: [G_2], confirma: false });
    await expect(alternarGrupo(d, { ...base, groupChatId: G_1, ligar: true })).rejects.toMatchObject({
      code: "filtro_nao_confirmado",
    });
    expect(d.db.gravarLinha).not.toHaveBeenCalled();
  });
  it("disabling LAST group resumes ignoring groups", async () => {
    const d = deps({ ligados: [G_1] });
    await expect(alternarGrupo(d, { ...base, groupChatId: G_1, ligar: false })).resolves.toEqual({ enabled: false });
    expect(d.setGroupIntake).toHaveBeenCalledWith(expect.anything(), "s1", false);
    expect(d.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "channel.group_disabled" }));
  });
  it("no WhatsApp confirmation means no enablement or writes", async () => {
    const d = deps({ confirma: false });
    await expect(alternarGrupo(d, { ...base, groupChatId: G_1, ligar: true })).rejects.toBeInstanceOf(GrupoError);
    expect(d.db.gravarLinha).not.toHaveBeenCalled();
    expect(d.audit).not.toHaveBeenCalled();
  });
  it("nongroup ids reject before effects", async () => {
    const d = deps();
    await expect(alternarGrupo(d, { ...base, groupChatId: "5521999990000@c.us", ligar: true })).rejects.toThrow();
    expect(d.setGroupIntake).not.toHaveBeenCalled();
  });
  it("accepts legacy hyphenated group chat ids measured on real servers", async () => {
    const d = deps();
    const withHyphen = "123-456@g.us";
    await expect(alternarGrupo(d, { ...base, groupChatId: withHyphen, ligar: true })).resolves.toEqual({
      enabled: true,
    });
  });
  it("throwing setGroupIntake rejects without enabling or persisting", async () => {
    const d = deps();
    d.setGroupIntake = vi.fn(async () => {
      throw new Error("timeout de rede");
    });
    await expect(alternarGrupo(d, { ...base, groupChatId: G_1, ligar: true })).rejects.toBeInstanceOf(GrupoError);
    await expect(alternarGrupo(d, { ...base, groupChatId: G_1, ligar: true })).rejects.toMatchObject({
      code: "filtro_nao_confirmado",
    });
    expect(d.db.gravarLinha).not.toHaveBeenCalled();
    expect(d.audit).not.toHaveBeenCalled();
  });

  it("I1: reenabling enabled groups rechecks intake without redundant database writes", async () => {
    const d = deps({ ligados: [G_1] });
    await expect(alternarGrupo(d, { ...base, groupChatId: G_1, ligar: true })).resolves.toEqual({ enabled: true });
    expect(d.setGroupIntake).toHaveBeenCalledWith(expect.anything(), "s1", true);
  });

  it("C1: disabling already-disabled groups with another enabled group leaves filter unchanged", async () => {
    const d = deps({ ligados: [G_2] });
    await expect(alternarGrupo(d, { ...base, groupChatId: G_1, ligar: false })).resolves.toEqual({ enabled: false });
    expect(d.setGroupIntake).not.toHaveBeenCalled();
    expect(d.audit).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ filtro_trocado: false }) }),
    );
  });

  it("I1: disabling persists BEFORE filter changes; write failures leave WhatsApp intact", async () => {
    const d = deps({ ligados: [G_1] });
    d.db.gravarLinha = vi.fn(async () => {
      throw new Error("banco fora do ar");
    });
    await expect(alternarGrupo(d, { ...base, groupChatId: G_1, ligar: false })).rejects.toThrow("banco fora do ar");
    expect(d.setGroupIntake).not.toHaveBeenCalled();
    expect(d.audit).not.toHaveBeenCalled();
  });

  it("I1: postwrite filter-disable failures log/audit without throwing", async () => {
    const d = deps({ ligados: [G_1] });
    const notice = vi.spyOn(logger, "warn").mockImplementation(() => {});
    d.setGroupIntake = vi.fn(async () => false);
    const r = await alternarGrupo(d, { ...base, groupChatId: G_1, ligar: false });
    expect(r).toEqual({ enabled: false });


    expect(d.db.gravarLinha).toHaveBeenCalledWith(
      ORG,
      SESS,
      expect.objectContaining({ group_chat_id: G_1, enabled: false }),
    );
    expect(d.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.group_disabled",
        metadata: expect.objectContaining({ filtro_trocado: true, filtro_desligado: false }),
      }),
    );
    expect(notice).toHaveBeenCalled();
    notice.mockRestore();
  });

  it("I1: postwrite filter-disable exceptions also log/audit without throwing", async () => {
    const d = deps({ ligados: [G_1] });
    const noticeLocal = vi.spyOn(logger, "warn").mockImplementation(() => {});
    d.setGroupIntake = vi.fn(async () => {
      throw new Error("transporte reiniciando");
    });
    const r = await alternarGrupo(d, { ...base, groupChatId: G_1, ligar: false });
    expect(r).toEqual({ enabled: false });
    expect(d.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ filtro_desligado: false, motivo_falha_do_filtro: "transporte reiniciando" }),
      }),
    );
    expect(noticeLocal).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ causa: "transporte reiniciando" }));
    noticeLocal.mockRestore();
  });
});

describe("definirIaDoGrupo", () => {
  const ai = { organizationId: ORG, channelSessionId: SESS, groupChatId: G_1, actorUserId: "u1", requestId: "r1" };

  it("enables AI on ENABLED groups without changing intake, and audits", async () => {
    const d = deps({ ligados: [G_1] });
    await expect(definirIaDoGrupo(d, { ...ai, iaResponde: true })).resolves.toEqual({ ia_responde: true });
    expect(d.db.definirIa).toHaveBeenCalledWith(ORG, SESS, G_1, true);

    expect(d.setGroupIntake).not.toHaveBeenCalled();
    expect(d.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "channel.group_ai_enabled",
        organizationId: ORG,
        actorUserId: "u1",
        metadata: expect.objectContaining({ group_chat_id: G_1, ia_responde: true }),
      }),
    );
  });

  it("disables AI key and audits", async () => {
    const d = deps({ ligados: [G_1], iaLiberado: [G_1] });
    await expect(definirIaDoGrupo(d, { ...ai, iaResponde: false })).resolves.toEqual({ ia_responde: false });
    expect(d.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "channel.group_ai_disabled", metadata: expect.objectContaining({ ia_responde: false }) }),
    );

    const list = await listarGruposDoNumero(d, { organizationId: ORG, channelSessionId: SESS });
    expect(list.find((g) => g.chatId === G_1)).toMatchObject({ enabled: true, iaResponde: false });
  });

  it("disabled/never-enabled groups reject without writes", async () => {
    const d = deps({ ligados: [] });
    await expect(definirIaDoGrupo(d, { ...ai, iaResponde: true })).rejects.toMatchObject({ code: "grupo_desligado" });
    expect(d.audit).not.toHaveBeenCalled();
  });

  it("nongroup ids reject before effects", async () => {
    const d = deps({ ligados: [G_1] });
    await expect(definirIaDoGrupo(d, { ...ai, groupChatId: "5521999990000@c.us", iaResponde: true })).rejects.toThrow();
    expect(d.db.definirIa).not.toHaveBeenCalled();
  });

  it("rejects channels lacking group capability", async () => {
    const d = deps({ ligados: [G_1], capability: "none" });
    await expect(definirIaDoGrupo(d, { ...ai, iaResponde: true })).rejects.toMatchObject({ code: "canal_sem_grupos" });
  });
});
