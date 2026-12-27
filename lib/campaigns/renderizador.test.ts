import { describe, expect, it } from "vitest";

import { fieldsUsedInText, render, timeBasedGreeting, usedVariables } from "./renderizador";

const TIMEZONE = "America/Sao_Paulo";

const AFTERNOON = new Date("2026-09-18T18:00:00.000Z");

const MORNING = new Date("2026-09-18T12:00:00.000Z");

describe("campaign renderer", () => {
  it("substitutes name and first name", () => {
    const r = render("Olá {{nome}}, tudo bem? Posso te chamar de {{primeiro_nome}}?", {
      nome: "Maria da Glória Prandini",
      });
    expect(r.texto).toBe("Olá Maria da Glória Prandini, tudo bem? Posso te chamar de Maria?");
    expect(r.faltando).toEqual([]);
  });

  it("tolerates spaces inside tokens", () => {
    const r = render("Oi {{  primeiro_nome  }}", { nome: "João Silva" });
    expect(r.texto).toBe("Oi João");
  });

  it("never sends incomplete text: missing variables are marked MISSING and retain their literals", () => {
    const r = render("Olá {{nome}}, tudo bem?", { nome: "   " });
    expect(r.faltando).toEqual(["nome"]);


    expect(r.texto).toBe("Olá {{nome}}, tudo bem?");
  });


  it("unknown tokens remain literal and are reported, never emptied", () => {
    const r = render("Oi {{sobrenome}}", { nome: "Ana Souza" });
    expect(r.texto).toBe("Oi {{sobrenome}}");
    expect(r.desconhecidas).toEqual(["sobrenome"]);
    expect(r.faltando).toEqual([]);
  });

  it("token-free text passes unchanged, including Unicode", () => {
    const t = "Oferta 🍇 com acento: vinícola é ótimo — 100%";
    expect(render(t, { nome: null }).texto).toBe(t);
  });

  it("greeting follows SEND TIME, not the text", () => {
    const morning = render("{{saudacao}}!", { nome: null }, { agora: MORNING, fuso: TIMEZONE });
    const afternoon = render("{{saudacao}}!", { nome: null }, { agora: AFTERNOON, fuso: TIMEZONE });
    expect(morning.texto).toBe("Good morning!");
    expect(afternoon.texto).toBe("Good afternoon!");
  });

  it("no instant in preview: greeting stays literal without inventing send time", () => {
    const r = render("{{saudacao}}!", { nome: null });
    expect(r.texto).toBe("{{saudacao}}!");
    expect(r.faltando).toEqual([]);
  });

  it("greeting boundaries follow spoken Portuguese in the requested timezone", () => {
    expect(timeBasedGreeting(new Date("2026-09-18T14:59:00.000Z"), TIMEZONE)).toBe("Good morning");
    expect(timeBasedGreeting(new Date("2026-09-18T15:00:00.000Z"), TIMEZONE)).toBe("Good afternoon");
    expect(timeBasedGreeting(new Date("2026-09-18T21:00:00.000Z"), TIMEZONE)).toBe("Good evening");

    expect(timeBasedGreeting(new Date("2026-09-18T15:00:00.000Z"), "UTC")).toBe("Good afternoon");
    expect(timeBasedGreeting(new Date("2026-09-18T11:00:00.000Z"), "UTC")).toBe("Good morning");
  });

  it("lists used variables without duplicates or inventions", () => {
    expect(usedVariables("{{nome}} e {{nome}} e {{saudacao}} e {{xpto}}").sort()).toEqual([
      "nome",
      "saudacao",
    ]);
    expect(usedVariables("texto seco")).toEqual([]);
  });

  it("executes nothing: path-like keys cannot traverse properties", () => {
    const r = render("{{constructor.name}} {{__proto__}}", { nome: "Ana" });
    expect(r.texto).toBe("{{constructor.name}} {{__proto__}}");
  });
});

describe("campaign custom fields", () => {
  it("resolves {{lead.gancho}} and {{contato.link_previa}} without changing other text", () => {
    const r = render(
      "Olá {{nome}}, achamos {{lead.gancho}} — prévia em {{contato.link_previa}}. {{saudacao}}!",
      {
        nome: "Ana Souza",
        lead: { gancho: "nota 3.2 no Google" },
        contato: { link_previa: "https://previa/ana" },
      },
      { agora: AFTERNOON, fuso: TIMEZONE },
    );
    expect(r.texto).toBe(
      "Olá Ana Souza, achamos nota 3.2 no Google — prévia em https://previa/ana. Good afternoon!",
    );
    expect(r.faltando).toEqual([]);
    expect(r.desconhecidas).toEqual([]);
  });

  it("FAILS when new text cannot resolve: missing values are MISSING, not partial text", () => {

    const withoutField = render("Olá {{nome}}, seu gancho: {{lead.gancho}}", {
      nome: "Ana Souza",
      lead: {},
    });
    expect(withoutField.faltando).toEqual(["lead.gancho"]);
    expect(withoutField.texto).toBe("Olá Ana Souza, seu gancho: {{lead.gancho}}");


    const withoutMap = render("Gancho: {{lead.gancho}}", { nome: "Ana Souza" });
    expect(withoutMap.faltando).toEqual(["lead.gancho"]);



    const blank = render("Link: {{contato.link_previa}}", {
      nome: "Ana Souza",
      contato: { link_previa: "   " },
    });
    expect(blank.faltando).toEqual(["contato.link_previa"]);
    expect(blank.texto).toBe("Link: {{contato.link_previa}}");
  });

  it("multiselect lists render readably; numbers and booleans become text", () => {
    const r = render("{{lead.tags}}|{{lead.score}}|{{lead.ativo}}", {
      nome: null,
      lead: { tags: ["agência", "reativação"], score: 0, ativo: false },
    });
    expect(r.texto).toBe("agência, reativação|0|false");
    expect(r.faltando).toEqual([]);

    const obj = render("{{lead.endereco}}", { nome: null, lead: { endereco: { rua: "A" } } });
    expect(obj.faltando).toEqual(["lead.endereco"]);
  });

  it("accepts automation paths ({{lead.custom_fields.x}}) and different field-name casing", () => {
    const r = render("{{lead.custom_fields.gancho}} e {{Lead.Gancho}}", {
      nome: null,
      lead: { gancho: "oi" },
    });
    expect(r.texto).toBe("oi e oi");
    expect(r.faltando).toEqual([]);
  });

  it("custom fields cannot traverse prototypes, even with malformed stored jsonb", () => {
    const r = render("{{lead.__proto__}} {{lead.constructor}} {{contato.prototype}}", {
      nome: "Ana",
      lead: {},
      contato: {},
    });
    expect(r.texto).toBe("{{lead.__proto__}} {{lead.constructor}} {{contato.prototype}}");

    expect(r.faltando).toEqual(["lead.__proto__", "lead.constructor", "contato.prototype"]);
    expect(r.desconhecidas).toEqual([]);
  });

  it("roots other than lead/contact remain literal and unknown, as in Inbox", () => {
    const r = render("Oi {{contact.name}} {{sobrenome}}", { nome: "Ana Souza" });
    expect(r.texto).toBe("Oi {{contact.name}} {{sobrenome}}");
    expect(r.desconhecidas).toEqual(["contact.name", "sobrenome"]);
    expect(r.faltando).toEqual([]);
  });

  it("lists text variables including custom-field paths", () => {
    expect(usedVariables("{{nome}} {{lead.gancho}} {{lead.gancho}} {{contato.link_previa}}").sort()).toEqual(
      ["contato.link_previa", "lead.gancho", "nome"],
    );
    expect(usedVariables("{{sobrenome}}")).toEqual([]);
  });

  it("reads custom fields only when the TEXT uses their root", () => {
    expect(fieldsUsedInText("Olá {{nome}}, {{saudacao}}!")).toEqual({ lead: false, contato: false });
    expect(fieldsUsedInText("Olá {{nome}}, {{lead.gancho}}")).toEqual({ lead: true, contato: false });
    expect(fieldsUsedInText("{{  contato.link_previa  }}")).toEqual({ lead: false, contato: true });

    expect(fieldsUsedInText("oi {{lead}}")).toEqual({ lead: false, contato: false });
  });
});

describe("registered values remain LITERAL even with two rendering passes", () => {


  const VALUE = "{{saudacao}} {{nome}} {{lead.outro}} $& $1";
  const sending = (frozen: string) =>
    render(frozen, { nome: "Ana Souza" }, { agora: AFTERNOON, fuso: TIMEZONE });

  it("token-like field values reach the contact exactly as stored", () => {
    const prep = render("Oi {{nome}}, {{lead.gancho}}", { nome: "Ana Souza", lead: { gancho: VALUE } });
    expect(prep.faltando).toEqual([]);
    const output = sending(prep.texto);
    expect(output.texto).toBe(`Oi Ana Souza, ${VALUE}`);
    expect(output.faltando).toEqual([]);
    expect(output.texto).not.toContain("⁠");
  });

  it("TEXT greetings still resolve at send time: the non-reinterpretation control", () => {
    const prep = render("{{saudacao}}, {{contato.link_previa}}", {
      nome: null,
      contato: { link_previa: "{{saudacao}}" },
    });
    expect(sending(prep.texto).texto).toBe("Good afternoon, {{saudacao}}");
  });

  it("registered names containing token syntax also remain literal", () => {
    const prep = render("Oi {{nome}}!", { nome: "{{saudacao}}" });
    expect(render(prep.texto, { nome: null }, { agora: AFTERNOON, fuso: TIMEZONE }).texto).toBe("Oi {{saudacao}}!");
  });

  it("test sends with one timed pass also preserve literal values", () => {
    const r = render("{{lead.gancho}}", { nome: null, lead: { gancho: VALUE } }, { agora: AFTERNOON, fuso: TIMEZONE });
    expect(r.texto).toBe(VALUE);
  });
});

describe("fallback text: {{variavel|\"reserva\"}}", () => {
  it("missing data uses fallback without counting as missing", () => {
    const r = render('Olá {{primeiro_nome|"aluno"}}, tudo bem?', { nome: null });
    expect(r.texto).toBe("Olá aluno, tudo bem?");
    expect(r.faltando).toEqual([]);
    expect(r.desconhecidas).toEqual([]);
  });

  it("present data ignores fallback", () => {
    expect(render('Olá {{primeiro_nome|"aluno"}}', { nome: "Ana Souza" }).texto).toBe("Olá Ana");
    expect(render('{{nome|"aluno"}}', { nome: "Ana Souza" }).texto).toBe("Ana Souza");
  });

  it("applies to names and contact/deal fields", () => {
    const r = render('{{nome|"cliente"}} {{contato.link|"sem link"}} {{lead.gancho|"seu negócio"}}', {
      nome: "  ",
      contato: { link: "" },
      lead: null,
    });
    expect(r.texto).toBe("cliente sem link seu negócio");
    expect(r.faltando).toEqual([]);
  });

  it("accepts typographic quotes and surrounding spaces", () => {
    expect(render("Oi {{primeiro_nome|“aluno”}}", { nome: null }).texto).toBe("Oi aluno");
    expect(render('Oi {{ primeiro_nome | " aluno " }}', { nome: null }).texto).toBe("Oi aluno");
  });

  it("regression: without `|`, text and missing-value behavior remain unchanged", () => {
    const r = render("Olá {{primeiro_nome}}, {{lead.gancho}}", { nome: null });
    expect(r.texto).toBe("Olá {{primeiro_nome}}, {{lead.gancho}}");
    expect(r.faltando).toEqual(["primeiro_nome", "lead.gancho"]);
  });

  it("greetings accept fallback but never use it", () => {
    expect(render('{{saudacao|"Olá"}}', { nome: null }).texto).toBe('{{saudacao|"Olá"}}');
    expect(render('{{saudacao|"Olá"}}', { nome: null }, { agora: AFTERNOON, fuso: TIMEZONE }).texto).toBe("Good afternoon");
  });

  it("fallback stays literal, including $& and $1, across both send passes", () => {
    const prep = render('{{saudacao}}, {{primeiro_nome|"aluno $& $1"}}', { nome: null });
    expect(prep.faltando).toEqual([]);
    const sending = render(prep.texto, { nome: "Ana" }, { agora: AFTERNOON, fuso: TIMEZONE });
    expect(sending.texto).toBe("Good afternoon, aluno $& $1");
  });

  it("malformed fallback does not match and text remains as written", () => {
    for (const expression of [
      '{{nome|"a{b"}}',
      '{{nome|"um "aluno""}}',
      "{{nome|aluno}}",
      "{{nome|'aluno'}}",
      '{{nome|""}}',
      '{{nome|"   "}}',
      `{{nome|"${"x".repeat(101)}"}}`,
    ]) {
      expect(render(expression, { nome: null }).texto, expression).toBe(expression);
    }
  });

  it("accepts fallbacks up to 100 characters", () => {
    const hundred = "x".repeat(100);
    expect(render(`{{nome|"${hundred}"}}`, { nome: null }).texto).toBe(hundred);
  });

  it("unknown variables with fallback stay literal instead of using fallback", () => {
    const r = render('Oi {{sobrenome|"x"}}', { nome: "Ana" });
    expect(r.texto).toBe('Oi {{sobrenome|"x"}}');
    expect(r.desconhecidas).toEqual(["sobrenome"]);
  });

  it("variaveisUsadas and camposUsadosNoTexto detect variables with fallback", () => {
    expect(usedVariables('{{primeiro_nome|"aluno"}} {{lead.gancho|"x"}}')).toEqual(["primeiro_nome", "lead.gancho"]);
    expect(fieldsUsedInText('{{contato.link|"x"}}')).toEqual({ lead: false, contato: true });
  });
});
