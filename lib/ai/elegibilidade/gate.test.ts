import { describe, expect, it } from "vitest";

import {
  AI_ALLOWLIST_TTL_DAYS_DEFAULT,
  decidirElegibilidade,
  lerModoDoGate,
  montarEstadoDeElegibilidade,
  ttlDaAutorizacaoMs,
  type EstadoDeElegibilidade,
} from "./gate";

const NOW = new Date("2026-08-27T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const base: EstadoDeElegibilidade = {
  orgStatus: "active",
  canalDesativado: false,
  modo: "open",
  forceHuman: false,
  contatoInterno: false,


  contatoDaEquipe: false,
  aiOptOut: false,
  botSilencedUntil: null,
  assigneeKind: "ai",

  iaComDono: false,
  aiAuthorizedAt: null,
  preGoLiveAtivo: false,
  numeroDeTesteAutorizado: false,
  agora: NOW,
  ttlMs: 21 * DAY,
};

describe("lerModoDoGate", () => {
  it("only allowlist enables the mode; absent/null/garbage means open", () => {
    expect(lerModoDoGate("allowlist")).toBe("allowlist");
    expect(lerModoDoGate("open")).toBe("open");
    expect(lerModoDoGate(undefined)).toBe("open");
    expect(lerModoDoGate(null)).toBe("open");
    expect(lerModoDoGate("ALLOWLIST")).toBe("open");
    expect(lerModoDoGate(42)).toBe("open");
  });
});

describe("decidirElegibilidade — open gate (existing behavior)", () => {
  it("generic unauthorized message ALLOWED: unchanged for unconfigured users", () => {
    const d = decidirElegibilidade({ ...base, modo: "open" });
    expect(d.permite).toBe(true);
    expect(d.motivo).toBe("gate_aberto");
  });

  it("force_human blocks even with an open gate", () => {
    const d = decidirElegibilidade({ ...base, modo: "open", forceHuman: true });
    expect(d.permite).toBe(false);
    expect(d.motivo).toBe("force_human");
    expect(d.bloqueioPorAllowlist).toBe(false);
  });

  it("#2379: always-human service blocks alone even with cleared force_human and valid authorization", () => {
    const d = decidirElegibilidade({
      ...base,
      modo: "allowlist",
      forceHuman: false,
      aiOptOut: true,
      aiAuthorizedAt: new Date(NOW.getTime() - DAY),
    });
    expect(d.permite).toBe(false);
    expect(d.motivo).toBe("ai_opt_out");
    expect(d.bloqueioPorAllowlist).toBe(false);
  });

  it("#2379: montarEstadoDeElegibilidade sets the flag only for literal true", () => {
    const raw = {
      aiGate: "open",
      forceHuman: false,
      assigneeKind: null,
      metadataDaConversa: null,
      botSilencedUntil: null,
      aiAuthorizedAt: null,
      orgStatus: "active",
      agora: NOW,
      ttlMs: DAY,
    };
    expect(montarEstadoDeElegibilidade({ ...raw, aiOptOut: true }).aiOptOut).toBe(true);
    expect(montarEstadoDeElegibilidade({ ...raw, aiOptOut: null }).aiOptOut).toBe(false);
    expect(montarEstadoDeElegibilidade({ ...raw, aiOptOut: "true" }).aiOptOut).toBe(false);
  });

  it("a human-owned conversation blocks even with an open gate", () => {
    const d = decidirElegibilidade({ ...base, modo: "open", assigneeKind: "user" });
    expect(d.permite).toBe(false);
    expect(d.motivo).toBe("conversa_de_humano");
  });

  describe("AI-with-owner mode", () => {
    it("human owner + mode ON → AI replies and the owner remains unchanged", () => {
      const d = decidirElegibilidade({ ...base, modo: "open", assigneeKind: "user", iaComDono: true });
      expect(d.permite).toBe(true);
      expect(d.motivo).toBe("gate_aberto");
    });

    it("human owner + mode OFF/absent → existing silence (conversa_de_humano)", () => {
      expect(decidirElegibilidade({ ...base, modo: "open", assigneeKind: "user", iaComDono: false }).motivo).toBe(
        "conversa_de_humano",
      );
      expect(decidirElegibilidade({ ...base, modo: "open", assigneeKind: "user" }).motivo).toBe("conversa_de_humano");
    });

    it("mode does NOT bypass force_human, opt-out, silence or internal-contact vetoes", () => {
      const mode = { ...base, modo: "open" as const, assigneeKind: "user", iaComDono: true };
      expect(decidirElegibilidade({ ...mode, forceHuman: true }).motivo).toBe("force_human");
      expect(decidirElegibilidade({ ...mode, aiOptOut: true }).motivo).toBe("ai_opt_out");
      expect(decidirElegibilidade({ ...mode, contatoInterno: true }).motivo).toBe("contato_interno");
      expect(
        decidirElegibilidade({ ...mode, botSilencedUntil: new Date(NOW.getTime() + DAY) }).motivo,
      ).toBe("conversa_silenciada");
    });

    it("mode does NOT relax allowlist: owner + mode without authorization stays blocked", () => {
      const d = decidirElegibilidade({ ...base, modo: "allowlist", assigneeKind: "user", iaComDono: true });
      expect(d.permite).toBe(false);
      expect(d.motivo).toBe("sem_autorizacao");
      expect(d.bloqueioPorAllowlist).toBe(true);
    });

    it("mode is inert WITHOUT an owner: grants nothing beyond channel authorization", () => {
      expect(decidirElegibilidade({ ...base, modo: "open", assigneeKind: null, iaComDono: true }).motivo).toBe(
        "gate_aberto",
      );
      expect(decidirElegibilidade({ ...base, modo: "open", assigneeKind: "user", iaComDono: true }).permite).toBe(true);
    });
  });

  it("future bot silence blocks; past silence does not", () => {
    expect(
      decidirElegibilidade({ ...base, modo: "open", botSilencedUntil: new Date(NOW.getTime() + DAY) }).permite,
    ).toBe(false);
    expect(
      decidirElegibilidade({ ...base, modo: "open", botSilencedUntil: new Date(NOW.getTime() - DAY) }).permite,
    ).toBe(true);
    expect(
      decidirElegibilidade({ ...base, modo: "open", botSilencedUntil: Number.POSITIVE_INFINITY }).permite,
    ).toBe(false);
  });
});

describe("decidirElegibilidade — allowlist gate (deny by default)", () => {
  it("test 1/3/4/9: ordinary UNAUTHORIZED contact message gets NO reply", () => {
    const d = decidirElegibilidade({ ...base, modo: "allowlist", aiAuthorizedAt: null });
    expect(d.permite).toBe(false);
    expect(d.motivo).toBe("sem_autorizacao");
    expect(d.bloqueioPorAllowlist).toBe(true);
  });

  it("test 6/7: a contact authorized within the window gets a reply", () => {
    const d = decidirElegibilidade({
      ...base,
      modo: "allowlist",
      aiAuthorizedAt: new Date(NOW.getTime() - 3 * DAY),
    });
    expect(d.permite).toBe(true);
    expect(d.motivo).toBe("autorizado");
  });

  it("an old submission outside the window does NOT reactivate AI", () => {
    const d = decidirElegibilidade({
      ...base,
      modo: "allowlist",
      aiAuthorizedAt: new Date(NOW.getTime() - 30 * DAY),
      ttlMs: 21 * DAY,
    });
    expect(d.permite).toBe(false);
    expect(d.motivo).toBe("autorizacao_expirada");
    expect(d.bloqueioPorAllowlist).toBe(true);
  });

  it("test 10: a human_only (force_human) conversation never receives replies even when authorized", () => {
    const d = decidirElegibilidade({
      ...base,
      modo: "allowlist",
      forceHuman: true,
      aiAuthorizedAt: new Date(NOW.getTime() - DAY),
    });
    expect(d.permite).toBe(false);
    expect(d.motivo).toBe("force_human");
  });

  it("test 2: an open authorized conversation receives replies regardless of conversation state", () => {
    const d = decidirElegibilidade({
      ...base,
      modo: "allowlist",
      assigneeKind: "ai",
      aiAuthorizedAt: new Date(NOW.getTime() - DAY),
    });
    expect(d.permite).toBe(true);
  });
});

describe("decidirElegibilidade — pre-go-live", () => {
  it("allows the chosen number even without global authorization", () => {
    const d = decidirElegibilidade({
      ...base,
      modo: "allowlist",
      preGoLiveAtivo: true,
      numeroDeTesteAutorizado: true,
      aiAuthorizedAt: null,
    });
    expect(d).toEqual({
      permite: true,
      motivo: "numero_de_teste",
      bloqueioPorAllowlist: false,
    });
  });

  it("blocks numbers outside the test list even if a campaign authorized them", () => {
    const d = decidirElegibilidade({
      ...base,
      modo: "allowlist",
      preGoLiveAtivo: true,
      numeroDeTesteAutorizado: false,
      aiAuthorizedAt: NOW,
    });
    expect(d).toEqual({
      permite: false,
      motivo: "fora_da_lista_de_teste",
      bloqueioPorAllowlist: true,
    });
  });

  it("human vetoes still override the test list", () => {
    const d = decidirElegibilidade({
      ...base,
      modo: "allowlist",
      preGoLiveAtivo: true,
      numeroDeTesteAutorizado: true,
      forceHuman: true,
    });
    expect(d.motivo).toBe("force_human");
  });
});

describe("ttlDaAutorizacaoMs", () => {
  it("default when absent/empty/invalid/zero/negative", () => {
    const expected = AI_ALLOWLIST_TTL_DAYS_DEFAULT * DAY;
    expect(ttlDaAutorizacaoMs({})).toBe(expected);
    expect(ttlDaAutorizacaoMs({ AI_ALLOWLIST_TTL_DAYS: "" })).toBe(expected);
    expect(ttlDaAutorizacaoMs({ AI_ALLOWLIST_TTL_DAYS: "abc" })).toBe(expected);
    expect(ttlDaAutorizacaoMs({ AI_ALLOWLIST_TTL_DAYS: "0" })).toBe(expected);
    expect(ttlDaAutorizacaoMs({ AI_ALLOWLIST_TTL_DAYS: "-5" })).toBe(expected);
  });
  it("respects configured values", () => {
    expect(ttlDaAutorizacaoMs({ AI_ALLOWLIST_TTL_DAYS: "7" })).toBe(7 * DAY);
  });
});

describe("decidirElegibilidade — nonoperational organization overrides everything", () => {
  it.each(["suspended", "redacted", "archived", "status_que_ainda_nao_existe", null])(
    "orgStatus %s → denies with org_nao_operante before force_human, silence, ownership or allowlist",
    (orgStatus) => {
      const d = decidirElegibilidade({
        ...base,
        orgStatus,
        modo: "allowlist",
        forceHuman: true,
        botSilencedUntil: new Date(NOW.getTime() + DAY),
        assigneeKind: "user",
        aiAuthorizedAt: NOW,
      });
      expect(d).toEqual({ permite: false, motivo: "org_nao_operante", bloqueioPorAllowlist: false });
    },
  );

  it("active org changes nothing (control): open gate still allows", () => {
    expect(decidirElegibilidade({ ...base, orgStatus: "active" }).motivo).toBe("gate_aberto");
  });
});

describe("decidirElegibilidade — disabled channel overrides everything except stopped org", () => {
  it("canalDesativado denies with canal_desativado even with an open gate and no other hold", () => {
    const d = decidirElegibilidade({ ...base, modo: "open", canalDesativado: true });
    expect(d).toEqual({ permite: false, motivo: "canal_desativado", bloqueioPorAllowlist: false });
  });

  it("canalDesativado overrides force_human, silence, human owner and allowlist", () => {
    const d = decidirElegibilidade({
      ...base,
      modo: "allowlist",
      canalDesativado: true,
      forceHuman: true,
      botSilencedUntil: new Date(NOW.getTime() + DAY),
      assigneeKind: "user",
      aiAuthorizedAt: NOW,
    });
    expect(d.motivo).toBe("canal_desativado");
  });

  it("stopped org overrides the channel (declared order): org_nao_operante first", () => {
    const d = decidirElegibilidade({ ...base, orgStatus: "suspended", canalDesativado: true });
    expect(d.motivo).toBe("org_nao_operante");
  });
});

describe("montarEstadoDeElegibilidade — organization travels with state", () => {
  it("absent orgStatus becomes null, which is nonoperational (fail-closed)", () => {
    const e = montarEstadoDeElegibilidade({
      aiGate: null,
      forceHuman: false,
      aiOptOut: false,
      assigneeKind: null,
      metadataDaConversa: null,
      botSilencedUntil: null,
      aiAuthorizedAt: null,
      orgStatus: undefined,
      agora: NOW,
      ttlMs: DAY,
    });
    expect(e.orgStatus).toBeNull();
    expect(decidirElegibilidade(e).motivo).toBe("org_nao_operante");
  });

  it("absent canalDesativado becomes false (older databases remain enabled)", () => {
    const e = montarEstadoDeElegibilidade({
      aiGate: "open",
      forceHuman: false,
      aiOptOut: false,
      assigneeKind: null,
      metadataDaConversa: null,
      botSilencedUntil: null,
      aiAuthorizedAt: null,
      orgStatus: "active",
      agora: NOW,
      ttlMs: DAY,
    });
    expect(e.canalDesativado).toBe(false);
    expect(decidirElegibilidade(e).motivo).toBe("gate_aberto");
  });

  it("only boolean true disables; string true and 1 do not", () => {
    for (const raw of ["true", 1]) {
      const e = montarEstadoDeElegibilidade({
        aiGate: "open",
        forceHuman: false,
        aiOptOut: false,
        assigneeKind: null,
        metadataDaConversa: null,
        botSilencedUntil: null,
        aiAuthorizedAt: null,
        orgStatus: "active",
        canalDesativado: raw,
        agora: NOW,
        ttlMs: DAY,
      });
      expect(e.canalDesativado).toBe(false);
    }
    const on = montarEstadoDeElegibilidade({
      aiGate: "open",
      forceHuman: false,
      aiOptOut: false,
      assigneeKind: null,
      metadataDaConversa: null,
      botSilencedUntil: null,
      aiAuthorizedAt: null,
      orgStatus: "active",
      canalDesativado: true,
      agora: NOW,
      ttlMs: DAY,
    });
    expect(decidirElegibilidade(on).motivo).toBe("canal_desativado");
  });
});

describe("#2353 · AI does not serve internal contacts", () => {
  it("internal contact gets NO reply, reason contato_interno and no allowlist block", () => {
    const d = decidirElegibilidade({ ...base, modo: "open", contatoInterno: true });
    expect(d).toEqual({ permite: false, motivo: "contato_interno", bloqueioPorAllowlist: false });
  });

  it("veto applies with an OPEN gate: a contact veto, not an allowlist requirement", () => {
    // O caso da issue: o robô está ligado no número; quem não pode ser atendido
    // é a equipe, o sócio, a família — não uma questão de autorização positiva.
    expect(decidirElegibilidade({ ...base, modo: "open", contatoInterno: true }).motivo).toBe(
      "contato_interno",
    );
  });

  it("like Take over (conversa_de_humano), bloqueioPorAllowlist is false: no job spending or error", () => {
    const internal = decidirElegibilidade({ ...base, modo: "allowlist", contatoInterno: true });
    const human = decidirElegibilidade({ ...base, modo: "allowlist", assigneeKind: "user" });
    expect(internal.bloqueioPorAllowlist).toBe(human.bloqueioPorAllowlist);
    expect(internal.bloqueioPorAllowlist).toBe(false);
  });

  it("declared order: a stronger veto (force_human) overrides internal contact", () => {
    const d = decidirElegibilidade({ ...base, modo: "open", contatoInterno: true, forceHuman: true });
    expect(d.motivo).toBe("force_human");
  });

  it("regression: a contact WITHOUT the tag is still served with an open gate", () => {
    const d = decidirElegibilidade({ ...base, modo: "open", contatoInterno: false });
    expect(d).toEqual({ permite: true, motivo: "gate_aberto", bloqueioPorAllowlist: false });
  });

  it("montarEstadoDeElegibilidade: internal tag intersects settings.crm.internal_contact_tags", () => {
    const withTag = montarEstadoDeElegibilidade({
      aiGate: "open",
      forceHuman: false,
      aiOptOut: false,
      assigneeKind: null,
      metadataDaConversa: null,
      botSilencedUntil: null,
      aiAuthorizedAt: null,
      orgStatus: "active",
      contactTags: [" Interno "],
      orgSettings: { crm: { internal_contact_tags: ["interno"] } },
      agora: NOW,
      ttlMs: DAY,
    });
    expect(withTag.contatoInterno).toBe(true);

    const withoutList = montarEstadoDeElegibilidade({
      aiGate: "open",
      forceHuman: false,
      aiOptOut: false,
      assigneeKind: null,
      metadataDaConversa: null,
      botSilencedUntil: null,
      aiAuthorizedAt: null,
      orgStatus: "active",
      contactTags: ["interno"],
      orgSettings: {},
      agora: NOW,
      ttlMs: DAY,
    });
    expect(withoutList.contatoInterno).toBe(false);
  });
});

describe("#3974 — a conversation with an owner still blocks AI", () => {
  it("owner + infinite silence (take over/assign) → conversa_silenciada", () => {
    const d = decidirElegibilidade({
      ...base,
      assigneeKind: "user",
      botSilencedUntil: Infinity,
    });
    expect(d.permite).toBe(false);
    expect(d.motivo).toBe("conversa_silenciada");
  });

  it("owner without silence (round-robin assignment) → conversa_de_humano", () => {
    const d = decidirElegibilidade({ ...base, assigneeKind: "user", botSilencedUntil: null });
    expect(d.permite).toBe(false);
    expect(d.motivo).toBe("conversa_de_humano");
  });
});
