import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  avaliarAvisoDaAssinatura,
  corpoDoAvisoDeAssinatura,
  KIND_ASSINATURA_DESCONECTADA,
  TITULO_DO_AVISO_DE_ASSINATURA,
  type ItemDaAssinaturaAberto,
} from "@/lib/ai/credenciais/assinatura-desconectada";
import { sincronizarAvisoDaAssinatura } from "@/lib/ai/credenciais/aviso-da-assinatura";

import { FakeSupabase } from "./helpers/fake-ai-credentials";

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const ORG = "44444444-4444-4444-8444-444444444444";

describe("the rule: 107 turns, ONE warning", () => {
  it("⭐ the first refusal OPENS; the following 106 UPDATE the same item", () => {
    const decisions = [];
    let item: ItemDaAssinaturaAberto | null = null;
    for (let shift = 0; shift < 107; shift += 1) {
      const decisao = avaliarAvisoDaAssinatura(
        { conectada: false, recusa: "refresh_token_revoked" },
        item,
      );
      decisions.push(decisao);

      if (decisao.acao === "abrir") item = { id: "item-1", body: decisao.corpo };
      if (decisao.acao === "atualizar") item = { id: "item-1", body: decisao.corpo };
    }

    expect(decisions.filter((d) => d.acao === "abrir")).toHaveLength(1);
    expect(decisions.filter((d) => d.acao === "atualizar")).toHaveLength(106);
    expect(decisions[0]?.acao).toBe("abrir");
    expect(decisions.slice(1).every((d) => d.acao === "atualizar")).toBe(true);
    if (decisions[0]?.acao !== "abrir") throw new Error("primeira decisão não abriu");
    expect(decisions[0].titulo).toBe(TITULO_DO_AVISO_DE_ASSINATURA);


    expect(decisions[0].corpo).toContain("the AI doesn't reply to customers");
    expect(decisions[0].corpo).toContain("The subscription quota is NOT the problem");


    expect(decisions[0].corpo).not.toContain("refresh_token_revoked");
    expect(decisions[0].corpo).toContain("OpenAI revoked the account's access");
  });

  it("⭐ returning login RESOLVES the open item — and nothing happens if it didn't exist", () => {
    const resolved = avaliarAvisoDaAssinatura({ conectada: true, recusa: null }, {
      id: "item-1",
      body: corpoDoAvisoDeAssinatura("invalid_grant"),
    });
    expect(resolved.acao).toBe("resolver");

    expect(avaliarAvisoDaAssinatura({ conectada: true, recusa: null }, null)).toEqual({
      acao: "nada",
    });
  });

  it("⭐ the reason arrives in the format that the shift passes (`falha:<rótulo>`), not just the pure label", () => {


    const body = corpoDoAvisoDeAssinatura("falha:refresh_token_revoked");
    expect(body).toContain("OpenAI revoked the account's access — someone disconnected, or the token was changed outside of here");
    expect(body).not.toContain("the login renewal failed for no identified reason");
    expect(corpoDoAvisoDeAssinatura("falha")).toContain("the login renewal failed for no identified reason");
  });

  it("refusal that is NOT login does not announce disconnected account", () => {
    expect(avaliarAvisoDaAssinatura({ conectada: false, recusa: null }, null)).toEqual({
      acao: "nada",
    });
  });
});

describe("the applicator: the item is ONE in the Central", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("⭐ two shifts in a row: one INSERT only, and the second is UPDATE", async () => {
    const db = new FakeSupabase();

    const first = await sincronizarAvisoDaAssinatura(db as never, {
      organizationId: ORG,
      conectada: false,
      recusa: "falha:refresh_token_revoked",
    });
    const second = await sincronizarAvisoDaAssinatura(db as never, {
      organizationId: ORG,
      conectada: false,
      recusa: "falha:refresh_token_revoked",
    });

    expect(first).toBe("aberto");
    expect(second).toBe("atualizado");
    const insercoes = db.operacoes.filter((o) => o.tipo === "insert");
    expect(insercoes, "107 turnos = 107 avisos").toHaveLength(1);
    expect(insercoes[0]?.dados).toMatchObject({
      organization_id: ORG,
      kind: KIND_ASSINATURA_DESCONECTADA,


      severity: "critical",
      status: "open",
      title: TITULO_DO_AVISO_DE_ASSINATURA,
    });

    expect(insercoes[0]?.dados).not.toHaveProperty("ref_kind");
    expect(insercoes[0]?.dados).not.toHaveProperty("ref_id");
    expect(db.linha?.kind).toBe("assinatura_desconectada");
  });

  it("⭐ when login comes back, the SAME item closes by itself", async () => {
    const db = new FakeSupabase();
    await sincronizarAvisoDaAssinatura(db as never, {
      organizationId: ORG,
      conectada: false,
      recusa: "token_expired",
    });
    const idOfItem = db.linha?.id;
    expect(idOfItem).toBeDefined();

    const outcome = await sincronizarAvisoDaAssinatura(db as never, {
      organizationId: ORG,
      conectada: true,
      recusa: null,
    });

    expect(outcome).toBe("resolvido");
    expect(db.linha?.status).toBe("resolved");
    expect(db.linha?.id).toBe(idOfItem);
    expect(String(db.linha?.body)).toContain("the account's login was renewed and the AI is replying again.");

    expect(db.operacoes.filter((o) => o.tipo === "insert")).toHaveLength(1);
  });

  it("without an item open and with a good login, nothing is written", async () => {
    const db = new FakeSupabase();
    const outcome = await sincronizarAvisoDaAssinatura(db as never, {
      organizationId: ORG,
      conectada: true,
      recusa: null,
    });
    expect(outcome).toBe("sem_mudanca");
    expect(db.operacoes.filter((o) => o.tipo !== "select")).toHaveLength(0);
  });
});
