import { describe, expect, it } from "vitest";

import { renderizarTextoDeFollowup } from "@/lib/automation/texto-do-followup";
import { renderTemplate } from "@/lib/automation/template";
import { renderizar } from "@/lib/campanhas/renderizador";
import { interpolateTemplate } from "@/lib/inbox/template-vars";
import { valorDaFonte } from "@/lib/channels/meta/variaveis-do-fluxo";
import { resolverVariaveis } from "@/lib/variaveis/resolvedor";

const CONTACT = {
  id: "c1",
  name: "Ana Souza",
  display_name: null,
  phone_number: "+5511999998888",
  email: "ana@exemplo.com",
  custom_fields: { link_previa: "https://loja.exemplo/previa/ana" },
};

const DEAL = {
  id: "l1",
  title: "Plano Pro",
  custom_fields: { servico: "Site institucional", destino: ["paris-franca"] },
};


const DATA_DO_FLOW = {
  nomeDoContato: "Ana Souza",
  camposDoNegocio: { servico: "Site institucional" },
};


const MEDIUM_DAY = new Date("2026-11-05T15:00:00.000Z");
const TIMEZONE = "America/Sao_Paulo";
const NOW = { instante: MEDIUM_DAY, fuso: TIMEZONE };


function inFourScreens(phrase: string): Record<string, string> {
  return {
    inbox: interpolateTemplate(phrase, { name: "Ana Souza", displayName: null }, NOW),
    automacao: renderTemplate(phrase, { contact: CONTACT, lead: DEAL }, undefined, NOW),
    followup: renderizarTextoDeFollowup(phrase, { contact: CONTACT, lead: DEAL }, NOW),
    campanha: renderizar(phrase, { nome: "Ana Souza" }, { agora: MEDIUM_DAY, fuso: TIMEZONE }).texto,
  };
}

describe("the same sentence, the same contact, the four screens", () => {
  it("`{{saudacao}}, {{primeiro_nome}}!` comes out the same in all four", () => {
    const exits = inFourScreens("{{saudacao}}, {{primeiro_nome}}!");
    expect(exits).toEqual({
      inbox: "Good afternoon, Ana!",
      automacao: "Good afternoon, Ana!",
      followup: "Good afternoon, Ana!",
      campanha: "Good afternoon, Ana!",
    });
  });

  it("`{{nome}}` comes out the same in all four", () => {
    const exits = inFourScreens("Olá, {{nome}}.");
    expect(new Set(Object.values(exits)).size).toBe(1);
    expect(exits.inbox).toBe("Olá, Ana Souza.");
  });

  it("at the moment of sending, `{{saudacao}}` is LITERAL in all four cases (does not become empty)", () => {
    const phrase = "{{saudacao}}, {{primeiro_nome}}!";
    const exits = {
      inbox: interpolateTemplate(phrase, { name: "Ana Souza" }),
      automacao: renderTemplate(phrase, { contact: CONTACT, lead: DEAL }),
      followup: renderizarTextoDeFollowup(phrase, { contact: CONTACT, lead: DEAL }),
      campanha: renderizar(phrase, { nome: "Ana Souza" }).texto,
    };
    expect(new Set(Object.values(exits)).size).toBe(1);
    expect(exits.campanha).toBe("{{saudacao}}, Ana!");
  });

  it("the reservation `{{primeiro_nome|\"aluno\"}}` is worth the same in all four", () => {
    const withoutName = "Oi {{primeiro_nome|\"aluno\"}}!";
    expect({
      inbox: interpolateTemplate(withoutName, { name: null }),
      automacao: renderTemplate(withoutName, { contact: { name: null } }),
      followup: renderizarTextoDeFollowup(withoutName, { contact: { name: null } }),
      campanha: renderizar(withoutName, { nome: null }).texto,
    }).toEqual({
      inbox: "Oi aluno!",
      automacao: "Oi aluno!",
      followup: "Oi aluno!",
      campanha: "Oi aluno!",
    });
  });

  it("text without a variable comes out IDENTICAL in all four cases (byte by byte)", () => {
    const raw = "  Oi! Tudo bem?\nLinha dois, sem chave nenhuma. { } %  ";
    for (const output of Object.values(inFourScreens(raw))) expect(output).toBe(raw);
  });
});

describe("the unique resolver: what each source does with what has no value", () => {
  it("`quandoVazio: vazio` returns empty string (automation)", () => {
    const r = resolverVariaveis("Olá, {{nome}}!", {}, { fonte: "automacao", quandoVazio: "vazio" });
    expect(r).toEqual({ texto: "Olá, !", vazias: ["nome"], desconhecidas: [], pular: false });
  });

  it("`quandoVazio: literal` holds the token (Inbox)", () => {
    const r = resolverVariaveis("Olá, {{nome}}!", {}, { fonte: "inbox", quandoVazio: "literal" });
    expect(r.texto).toBe("Olá, {{nome}}!");
    expect(r.vazias).toEqual(["nome"]);
  });

  it("`quandoVazio: remover` removes the marking and the neighboring space (follow-up)", () => {
    const r = resolverVariaveis("Oi {{primeiro_nome}}!", {}, { fonte: "automacao", quandoVazio: "remover" });
    expect(r.texto).toBe("Oi!");
  });

  it("`quandoVazio: pular` keeps the token and tags the person (campaign)", () => {
    const r = resolverVariaveis("Olá, {{nome}}!", {}, { fonte: "campanha", quandoVazio: "pular" });
    expect(r).toEqual({ texto: "Olá, {{nome}}!", vazias: ["nome"], desconhecidas: [], pular: true });
  });
});

describe("the opposing sides: what happens when it doesn't work out", () => {
  it("(a) UNKNOWN variable: each screen declares its output, and none breaks the sending", () => {
    const phrase = "Oi, {{variavel_que_nao_existe}}!";
    const inbox = interpolateTemplate(phrase, { name: "Ana Souza" }, NOW);
    const automation = renderTemplate(phrase, { contact: CONTACT, lead: DEAL }, undefined, NOW);
    const followUp = renderizarTextoDeFollowup(phrase, { contact: CONTACT, lead: DEAL }, NOW);
    const campaign = renderizar(phrase, { nome: "Ana Souza" }, { agora: MEDIUM_DAY, fuso: TIMEZONE });


    expect(inbox).toBe("Oi, {{variavel_que_nao_existe}}!");

    expect(automation).toBe("Oi, !");
    expect(followUp).toBe("Oi,!");

    expect(campaign.texto).toBe("Oi, {{variavel_que_nao_existe}}!");
    expect(campaign.desconhecidas).toEqual(["variavel_que_nao_existe"]);
    expect(campaign.faltando).toEqual([]);
  });

  it("(b) contact WITHOUT the data: empty declared, never the word `undefined`", () => {
    const withoutCompany = { contact: { name: "Ana Souza" }, lead: { custom_fields: {} } };
    const phrase = "Na {{lead.empresa}}.";
    const exits = [
      renderTemplate(phrase, withoutCompany),
      renderizarTextoDeFollowup(phrase, withoutCompany),
      renderizar(phrase, { nome: "Ana Souza" }, { agora: MEDIUM_DAY, fuso: TIMEZONE }).texto,
      interpolateTemplate(phrase, { name: "Ana Souza" }),
    ];
    for (const output of exits) {
      expect(output).not.toContain("undefined");
      expect(output).not.toContain("null");
    }

    expect(exits[0]).toBe("Na .");
  });

  it("(c) ALREADY RECORDED automation with the positional map continues to solve the same", () => {
    expect(valorDaFonte({ kind: "contact_name" }, DATA_DO_FLOW)).toBe("Ana Souza");
    expect(valorDaFonte({ kind: "contact_first_name" }, DATA_DO_FLOW)).toBe("Ana");
    expect(valorDaFonte({ kind: "lead_custom", key: "servico" }, DATA_DO_FLOW)).toBe(
      "Site institucional",
    );


    expect(valorDaFonte({ kind: "variavel", chave: "saudacao" }, DATA_DO_FLOW)).toBeNull();
  });

  it("(d) value with `{{` in the middle DOES NOT go into a loop: it solves once and stops", () => {

    const nameWithKeys = "Ana {{primeiro_nome}} Souza";
    const contact = { contact: { name: nameWithKeys }, lead: {} };
    expect(renderTemplate("Oi, {{nome}}!", contact)).toBe("Oi, Ana {{primeiro_nome}} Souza!");
    expect(renderizarTextoDeFollowup("Oi, {{nome}}!", contact)).toBe(
      "Oi, Ana {{primeiro_nome}} Souza!",
    );
    expect(renderizar("Oi, {{nome}}!", { nome: nameWithKeys }, { agora: MEDIUM_DAY, fuso: TIMEZONE }).texto).toBe(
      "Oi, Ana {{primeiro_nome}} Souza!",
    );
    expect(interpolateTemplate("Oi, {{nome}}!", { name: nameWithKeys })).toBe(
      "Oi, Ana {{primeiro_nome}} Souza!",
    );
  });

  it("(e) other organization is left intact: the resolver does not save state between calls", () => {
    const org = { contact: { name: "Ana Souza" } };
    const orgB = { contact: { name: "Bruno Lima" } };
    expect(renderTemplate("{{nome}}", org)).toBe("Ana Souza");
    expect(renderTemplate("{{nome}}", orgB)).toBe("Bruno Lima");

    expect(renderTemplate("{{nome}}", org)).toBe("Ana Souza");
    expect(interpolateTemplate("{{nome}}", { name: "Carla Dias" })).toBe("Carla Dias");
    expect(renderizar("{{nome}}", { nome: "Davi" }, { agora: MEDIUM_DAY, fuso: TIMEZONE }).texto).toBe(
      "Davi",
    );
  });
});
