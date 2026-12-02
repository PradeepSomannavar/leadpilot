import { describe, expect, it } from "vitest";

import {
  CHAVE_DO_TEXTO_RETIDO,
  PERFIS_AUTORIZAVEIS,
  blocoDoTextoRetido,
  mascararTextoRetido,
  perfisDoTextoRetido,
  podeVerTextoRetido,
} from "./texto-retido";

const withProfiles = (profiles: unknown) => ({ [CHAVE_DO_TEXTO_RETIDO]: { perfis: profiles } });

describe("perfis autorizados — começthe vazio", () => {
  it("without bloco in settings, ninguém vê — nem admin", () => {
    expect(perfisDoTextoRetido({})).toEqual([]);
    expect(perfisDoTextoRetido(null)).toEqual([]);
    expect(perfisDoTextoRetido(undefined)).toEqual([]);
    expect(podeVerTextoRetido({}, "admin")).toBe(false);
  });

  it("bloco vazio and formatos errados negam, in vez of estourar", () => {
    expect(perfisDoTextoRetido({ [CHAVE_DO_TEXTO_RETIDO]: {} })).toEqual([]);
    expect(perfisDoTextoRetido({ [CHAVE_DO_TEXTO_RETIDO]: "admin" })).toEqual([]);
    expect(perfisDoTextoRetido(withProfiles("admin"))).toEqual([]);
    expect(perfisDoTextoRetido(withProfiles([null, 7, {}]))).toEqual([]);
    expect(perfisDoTextoRetido("texto")).toEqual([]);
  });

  it("role unknown and `ai_operator` sãthe descartados in the reading", () => {
    expect(perfisDoTextoRetido(withProfiles(["admin", "super_admin", "ai_operator"]))).toEqual([
      "admin",
    ]);
  });
});

describe("perfis autorizados — by organizaçãthe", () => {
  it("the lista of the organizaçãthe nãthe counts for the outra", () => {
    const orgA = withProfiles(["manager"]);
    const orgB = withProfiles([]);

    expect(podeVerTextoRetido(orgA, "manager")).toBe(true);
    expect(podeVerTextoRetido(orgB, "manager")).toBe(false);
  });

  it("lê só the perfis marcados, in the ordem in that foram gravados", () => {
    expect(perfisDoTextoRetido(withProfiles(["admin", "manager"]))).toEqual(["admin", "manager"]);
    expect(blocoDoTextoRetido(["manager"])).toEqual({ perfis: ["manager"] });
  });

  it("the perfis oferecidos to the administrator sãthe the papéis humanos", () => {
    expect([...PERFIS_AUTORIZAVEIS]).toEqual(["viewer", "agent", "manager", "admin"]);
  });

  it("role nulo NEVER vê", () => {
    expect(podeVerTextoRetido(withProfiles(["viewer"]), null)).toBe(false);
    expect(podeVerTextoRetido(withProfiles(["viewer"]), undefined)).toBe(false);
  });
});

describe("máscara of the payload of the conversation", () => {
  const deletedByContact = {
    direction: "inbound",
    revoked_at: "2026-11-10T12:00:00.000Z",
    body: "texto fictício que o contato apagou",
    media_derived_text: null as string | null,
  };

  it("apagada by the contact: the corpo nãthe leaves and the sinal of texto retido stays", () => {
    const masked = mascararTextoRetido(deletedByContact, true);
    expect(masked.body).toBeNull();
    expect(masked.texto_retido).toBe(true);
    expect(JSON.stringify(masked)).not.toContain("texto fictício");
  });

  it("transcriçãthe of míday of the apagada também nãthe leaves", () => {
    const masked = mascararTextoRetido({
      ...deletedByContact,
      body: null,
      media_derived_text: "áudio transcrito fictício",
    }, true);
    expect(masked.media_derived_text).toBeNull();


    expect(masked.texto_retido).toBeUndefined();
  });

  it("porta DESLIGADA (lista vazia): mascara igual and NÃthe promete botãthe", () => {
    const masked = mascararTextoRetido(deletedByContact, false);
    expect(masked.body).toBeNull();
    expect(masked.texto_retido).toBeUndefined();
    expect(JSON.stringify(masked)).not.toContain("texto fictício");
  });

  it("without corpo restante: mascara and NÃthe promete botãthe", () => {
    const masked = mascararTextoRetido({ ...deletedByContact, body: "   " }, true);
    expect(masked.body).toBeNull();
    expect(masked.texto_retido).toBeUndefined();
  });

  it("apagada by the ATENDENTE mantém the corpo (the régua of the balãthe nãthe muda)", () => {
    const masked = mascararTextoRetido({ ...deletedByContact, direction: "outbound" }, true);
    expect(masked.body).toBe("texto fictício que o contato apagou");
    expect(masked.texto_retido).toBeUndefined();
  });

  it("message viva passes intacta", () => {
    const live = { direction: "inbound", revoked_at: null, body: "oi" };
    expect(mascararTextoRetido(live, true)).toEqual(live);
  });
});
