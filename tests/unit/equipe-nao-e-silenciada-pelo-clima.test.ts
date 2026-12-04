import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

import { decidirElegibilidade, type EstadoDeElegibilidade } from "@/lib/ai/elegibilidade/gate";
import { ehContatoDaEquipe } from "@/lib/contacts/tags-da-equipe";

const CONV = "44444444-4444-4444-8444-444444444444";
const ORG = "22222222-2222-4222-8222-222222222222";
const CONTACT = "66666666-6666-4666-8666-666666666666";

const warnLeadCrm = vi.fn(async (..._a: unknown[]) => ({ avisado: true }));
const decide = vi.fn();

vi.mock("@/lib/ai/handoff/aviso-ao-lead", () => ({
  avisarLeadDoCrm: (...a: unknown[]) => warnLeadCrm(...a),
}));
vi.mock("@/lib/ai/elegibilidade/consulta-supabase", () => ({
  decidirElegibilidadeDaConversaViaSupabase: (...a: unknown[]) => decide(...a),
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const updates: Array<Record<string, unknown>> = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: () => chain,
      update: (p: Record<string, unknown>) => {
        updates.push(p);
        return chain;
      },
      insert: () => chain,
      eq: () => chain,
      maybeSingle: () =>
        Promise.resolve({
          data: {
            id: CONV,
            organization_id: ORG,
            contact_id: CONTACT,
            last_handoff_at: null,
            last_handoff_reason: null,
          },
          error: null,
        }),
      then: (r: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(r),
    };
    return {
      from: () => chain,
      rpc: () => Promise.resolve({ error: null }),
      channel: () => ({ send: () => Promise.resolve(), subscribe: () => ({}) }),
    };
  },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(), isServiceRoleConfigured: () => false }));

import { triggerHandoff } from "@/lib/ai/handoff/orchestrator";



function state(extra: Partial<EstadoDeElegibilidade> = {}): EstadoDeElegibilidade {
  return {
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
    agora: new Date("2026-10-20T12:00:00Z"),
    ttlMs: 21 * 24 * 60 * 60 * 1000,
    ...extra,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  updates.length = 0;
});

describe("#3534 Team contact is not passed or muted by weather", () => {
  it("triggerHandoff('low_sentiment') for team contact → DOES NOT trigger and DOES NOT play the conversation", async () => {
    decide.mockResolvedValue({
      permite: true,
      motivo: "gate_aberto",
      bloqueioPorAllowlist: false,
      contatoDaEquipe: true,
    });

    const r = await triggerHandoff({
      conversationId: CONV,
      organizationId: ORG,
      reason: "low_sentiment",
      origem: "sentimento",
    });

    expect(r.triggered).toBe(false);
    expect(r.reason).toBe("contato_da_equipe:sem_repasse_por_clima");


    expect(updates, "a conversa da equipe foi silenciada/mexida").toHaveLength(0);
    expect(warnLeadCrm).not.toHaveBeenCalled();
  });

  it("CONTROL: the same reason, in a contact outside the list, continues to pass and silence", async () => {
    decide.mockResolvedValue({
      permite: true,
      motivo: "gate_aberto",
      bloqueioPorAllowlist: false,
      contatoDaEquipe: false,
    });

    const r = await triggerHandoff({
      conversationId: CONV,
      organizationId: ORG,
      reason: "low_sentiment",
      origem: "sentimento",
    });

    expect(r.triggered).toBe(true);
    const ofConversation = updates.find((u) => "bot_silenced_until" in u);
    expect(ofConversation, "o cliente irritado deixou de ser passado/silenciado").toMatchObject({
      status: "pending",
      bot_silenced_until: "infinity",
      last_handoff_reason: "low_sentiment",
    });
  });

  it("other reasons (not weather) follow the usual path for team contact", async () => {
    decide.mockResolvedValue({
      permite: true,
      motivo: "gate_aberto",
      bloqueioPorAllowlist: false,
      contatoDaEquipe: true,
    });

    const r = await triggerHandoff({
      conversationId: CONV,
      organizationId: ORG,
      reason: "requested_human",
      origem: "legado_pedido",
    });

    expect(r.triggered).toBe(true);
  });

  it("SHIFT: team contact follows the channel rule — allowlist without authorization slash", () => {
    const allowlist = { modo: "allowlist" } satisfies Partial<EstadoDeElegibilidade>;
    const ofTeam = decidirElegibilidade(state({ ...allowlist, contatoDaEquipe: true }));
    expect(ofTeam).toMatchObject({ permite: false, motivo: "sem_autorizacao" });


    expect(decidirElegibilidade(state(allowlist))).toEqual(ofTeam);
  });

  it("SHIFT: in pre-go-live only the test list authorizes — team etiquette does not", () => {
    const preGoLive = {
      modo: "allowlist",
      preGoLiveAtivo: true,
      numeroDeTesteAutorizado: false,

      aiAuthorizedAt: new Date("2026-10-19T12:00:00Z"),
    } satisfies Partial<EstadoDeElegibilidade>;
    expect(decidirElegibilidade(state({ ...preGoLive, contatoDaEquipe: true }))).toMatchObject({
      permite: false,
      motivo: "fora_da_lista_de_teste",
    });


    expect(
      decidirElegibilidade(
        state({ ...preGoLive, numeroDeTesteAutorizado: true, contatoDaEquipe: true }),
      ),
    ).toMatchObject({ permite: true, motivo: "numero_de_teste" });
  });

  it("SHIFT: hard vetoes continue to win the team (no one runs over a person)", () => {


    expect(decidirElegibilidade(state({ contatoDaEquipe: true }))).toMatchObject({
      permite: true,
      motivo: "gate_aberto",
    });
    for (const extra of [
      { botSilencedUntil: Number.POSITIVE_INFINITY },
      { assigneeKind: "user" },
      { forceHuman: true },
      { aiOptOut: true },
      { canalDesativado: true },
      { orgStatus: "suspended" },
    ] satisfies Array<Partial<EstadoDeElegibilidade>>) {
      expect(decidirElegibilidade(state({ contatoDaEquipe: true, ...extra })).permite).toBe(false);
    }
  });
});

describe("#3534 · the team ruler", () => {
  it("normalizes both sides like the internal list", () => {
    expect(ehContatoDaEquipe(["Socio"], ["socio"])).toBe(true);
    expect(ehContatoDaEquipe([" sócio "], ["sócio"])).toBe(true);
    expect(ehContatoDaEquipe(["cliente"], ["socio"])).toBe(false);
    expect(ehContatoDaEquipe(null, ["socio"])).toBe(false);
    expect(ehContatoDaEquipe(["socio"], [])).toBe(false);
    expect(ehContatoDaEquipe(["socio"], null)).toBe(false);
  });

  it("both transports read `contacts.tags` and the decision carries the ruler", () => {
    const withoutComments = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const source = (rel: string) =>
      withoutComments(readFileSync(path.join(process.cwd(), rel), "utf8"));

    const pg = source("lib/ai/elegibilidade/consulta-pg.ts");
    expect(pg).toMatch(/ct\.tags\s+as contact_tags/);
    expect(pg).toMatch(/contactTags:\s*r\.contact_tags/);
    expect(pg).toMatch(/contatoDaEquipe:\s*estado\.contatoDaEquipe/);

    const sb = source("lib/ai/elegibilidade/consulta-supabase.ts");
    expect(sb).toMatch(/contacts:contact_id\([^)]*\btags\b/);
    expect(sb).toMatch(/contactTags:\s*row\.contacts\?\.tags/);
    expect(sb).toMatch(/contatoDaEquipe:\s*estado\.contatoDaEquipe/);

    const gate = source("lib/ai/elegibilidade/gate.ts");
    expect(gate).toMatch(
      /contatoDaEquipe:\s*ehContatoDaEquipe\(raw\.contactTags,\s*tagsDaEquipeDaOrg\(raw\.orgSettings\)\)/,
    );

    expect(gate).not.toMatch(/if \(e\.contatoDaEquipe\)/);
  });
});
