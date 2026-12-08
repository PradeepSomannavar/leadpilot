import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { renderTemplate } from "@/lib/automation/template";
import {
  FIELD_ROOTS as RAIZES_DA_CAMPANHA,
  render,
} from "@/lib/campanhas/renderizador";
import { sourceValue, type VariableSource } from "@/lib/channels/meta/variaveis-do-fluxo";
import { interpolateTemplate } from "@/lib/inbox/template-vars";
import { replaceVariables } from "@/lib/propostas/documento/variaveis";
import {
  RESOLVER_FILES,
  KNOWN_GAPS,
  VARIABLE_FIELD_ROOTS,
  RESOLVERS,
  DIVERGENT_MEANINGS,
  WILDCARD_SUFFIX,
  CATALOG_VARIABLES,
  OPEN_VOCABULARIES,
  isWildcard,
  exclusiveEntriesFor,
  catalogNames,
  normalizeToken,
  catalogVariable,
  variablesFor,
} from "@/lib/variaveis/catalogo";

const ROOT = join(__dirname, "..", "..");
const CATALOG = join(ROOT, "lib", "variaveis", "catalogo.ts");
const INBOX = "lib/inbox/template-vars.ts";
const CAMPAIGN = "lib/campanhas/renderizador.ts";
const AUTOMATION = "lib/automation/template.ts";
const FLOW = "lib/channels/meta/variaveis-do-fluxo.ts";
const SELECTOR = "app/app/webhooks/_components/ActionConfigForm.tsx";
const PROPOSAL = "lib/propostas/documento/variaveis.ts";

const source = (file: string): string => readFileSync(join(ROOT, file), "utf8");


function keysObject(text: string, name: string): string[] {
  const block = new RegExp(`${name}(?:\\s*:[^=]+)?\\s*=\\s*\\{([\\s\\S]*?)\\n\\};`).exec(text);
  if (!block) throw new Error(`${name} não encontrado no fonte`);
  const keys = [...(block[1] ?? "").matchAll(/^\s*([a-zA-Z_][a-zA-Z0-9_]*):\s*"/gm)].map(
    (m) => m[1] as string,
  );
  if (keys.length === 0) throw new Error(`${name} está vazio no fonte`);
  return keys;
}


const ALIASES_OF_AUTOMATION = keysObject(source(AUTOMATION), "const ALIASES");


const ORIGENS_DO_FLOW = [
  ...source(FLOW).matchAll(/kind:\s*z\.literal\("([a-z_]+)"\)/g),
].map((m) => m[1] as string);

const SCREENS_WITH_SELECTOR: { arquivo: string; fonte: string }[] = [
  { arquivo: SELECTOR, fonte: "automacao" },
  { arquivo: "app/app/ai/followups/[id]/_components/forms/ActionForm.tsx", fonte: "automacao" },
  { arquivo: "app/app/campaigns/new/_client.tsx", fonte: "campanha" },
  { arquivo: "app/app/campaigns/[id]/edit/_client.tsx", fonte: "campanha" },
  { arquivo: "app/app/templates/_components/TemplateFormDialog.tsx", fonte: "inbox" },
];

const CONTACT = { name: "Ana Souza" };
const VALUES = {
  nome: "Ana Souza",
  lead: { gancho: "do bolo", title: "Maria" },
  contato: { gancho: "ctt" },
};

const WHEN = { agora: new Date("2026-10-29T15:00:00Z"), fuso: "America/Sao_Paulo" };

const NOW_INBOX = { instante: WHEN.agora, fuso: WHEN.fuso };

const CONTEXT = {
  contact: {
    name: "Ana Souza",
    phone_number: "+5511999998888",
    email: "ana@exemplo.com",
    custom_fields: { gancho: "cf-contato" },
  },
  lead: { title: "Negocio X", custom_fields: { gancho: "cf-negocio" } },
};

const TOKEN_OF_EXEMPLO: Record<string, string> = {
  nome: "{{nome}}",
  primeiro_nome: "{{primeiro_nome}}",
  saudacao: "{{saudacao}}",
  telefone: "{{telefone}}",
  email: "{{email}}",
  "lead.*": "{{lead.gancho}}",
  "contato.*": "{{contato.gancho}}",
  "contact.*": "{{contact.phone_number}}",
};

describe("the catalog describes what Inbox and the campaign do, variable by variable", () => {
  const cases: { token: string; inbox: string; campanha: string }[] = [
    { token: "{{nome}}", inbox: "Ana Souza", campanha: "Ana Souza" },
    { token: "{{primeiro_nome}}", inbox: "Ana", campanha: "Ana" },
    { token: "{{saudacao}}", inbox: "Good afternoon", campanha: "Good afternoon" },
    { token: "{{lead.gancho}}", inbox: "{{lead.gancho}}", campanha: "do bolo" },
    {
      token: "{{contato.gancho}}",
      inbox: "{{contato.gancho}}",
      campanha: "ctt",
    },
  ];

  for (const caseValue of cases) {
    it(`${caseValue.token}: Inbox returns "${caseValue.inbox}", campaign returns "${caseValue.campanha}"`, () => {
      const inbox = interpolateTemplate(caseValue.token, CONTACT, NOW_INBOX);
      const campaign = render(caseValue.token, VALUES, WHEN);

      expect(inbox).toBe(caseValue.inbox);
      expect(campaign.texto).toBe(caseValue.campanha);
      expect(campaign.faltando).toEqual([]);
      expect(campaign.desconhecidas).toEqual([]);


      const resolveram = (["inbox", "campanha"] as const).filter((r) =>
        r === "inbox" ? inbox !== caseValue.token : campaign.texto !== caseValue.token,
      );
      const entry = catalogVariable(caseValue.token);
      expect(entry, `${caseValue.token} não está no catálogo`).not.toBeNull();
      for (const r of resolveram) {
        expect(entry!.disponivelEm, `${caseValue.token} resolve em ${r} e o catálogo não diz`).toContain(
          r,
        );
      }
    });
  }
});

describe("the catalog describes what the automation does, variable by variable", () => {
  const cases: { token: string; esperado: string }[] = [
    { token: "{{nome}}", esperado: "Ana Souza" },
    { token: "{{primeiro_nome}}", esperado: "Ana" },


    { token: "{{telefone}}", esperado: CONTEXT.contact.phone_number },
    { token: "{{email}}", esperado: "ana@exemplo.com" },


    { token: "{{saudacao}}", esperado: "{{saudacao}}" },

    { token: "{{lead.title}}", esperado: "Negocio X" },
    { token: "{{lead.custom_fields.gancho}}", esperado: "cf-negocio" },
    { token: "{{gancho}}", esperado: "cf-negocio" },
    { token: "{{contact.custom_fields.gancho}}", esperado: "cf-contato" },
  ];

  for (const caseValue of cases) {
    it(`${caseValue.token}: renderTemplate returns "${caseValue.esperado}"`, () => {
      expect(renderTemplate(caseValue.token, CONTEXT)).toBe(caseValue.esperado);
    });
  }
});

describe("every variable that a source knows is in the catalog", () => {
  it(`Inbox (${INBOX}): resolves the entire catalog there and nothing else`, () => {
    for (const name of variablesFor("inbox")) {
      const token = TOKEN_OF_EXEMPLO[name]!;
      expect(
        interpolateTemplate(token, CONTACT, NOW_INBOX),
        `${name} está catalogada no Inbox (${INBOX}) e não resolve lá`,
      ).not.toBe(token);
    }
    for (const v of CATALOG_VARIABLES.filter((v) => !v.disponivelEm.includes("inbox"))) {
      const token = TOKEN_OF_EXEMPLO[v.nome]!;
      expect(
        interpolateTemplate(token, CONTACT, NOW_INBOX),
        `${v.nome} NÃO está catalogada no Inbox e mesmo assim resolve em ${INBOX}`,
      ).toBe(token);
    }
  });

  it(`campaign (${CAMPAIGN}): solves the entire catalog there and nothing else`, () => {


    for (const root of RAIZES_DA_CAMPANHA) {
      expect(VARIABLE_FIELD_ROOTS as readonly string[]).toContain(root);
    }
    for (const name of variablesFor("campanha")) {
      const token = TOKEN_OF_EXEMPLO[name]!;
      const r = render(token, VALUES, WHEN);
      expect(r.desconhecidas, `${name} está catalogada na campanha e saiu desconhecida`).toEqual([]);
      expect(r.texto, `${name} está catalogada na campanha (${CAMPAIGN}) e não resolve`).not.toBe(
        token,
      );
    }
    const catalog = new Set(variablesFor("campanha"));
    for (const v of CATALOG_VARIABLES.filter((v) => !v.disponivelEm.includes("campanha"))) {
      expect(catalog.has(v.nome), `${v.nome} sai da campanha e o catálogo diz que sim`).toBe(
        false,
      );
      expect(render(TOKEN_OF_EXEMPLO[v.nome]!, VALUES, WHEN).desconhecidas.length).toBe(1);
    }
  });

  it(`automation (${AUTOMATION}): all renderTemplate alias`, () => {
    expect(ALIASES_OF_AUTOMATION.length).toBeGreaterThan(0);
    for (const key of ALIASES_OF_AUTOMATION) {
      const token = `{{${key}}}`;
      const entry = catalogVariable(token);
      expect(
        entry,
        `${key} resolve em ${AUTOMATION} (ALIASES) e não está no catálogo`,
      ).not.toBeNull();
      expect(entry!.disponivelEm, `${key} existe em ${AUTOMATION} e o catálogo não diz`).toContain(
        "automacao",
      );
    }
  });

  it(`automation (${AUTOMATION}): each alias actually resolves, not just written`, () => {


    const expected: Record<string, string> = {
      nome: "Ana Souza",
      primeiro_nome: "Ana",
      telefone: CONTEXT.contact.phone_number,
      email: "ana@exemplo.com",
    };
    for (const key of ALIASES_OF_AUTOMATION) {
      const expectedOfKey = expected[key];
      expect(
        expectedOfKey,
        `${key} é alias novo em ${AUTOMATION}: escolha o valor esperado neste teste`,
      ).toBeDefined();
      expect(renderTemplate(`{{${key}}}`, CONTEXT)).toBe(expectedOfKey);
    }
  });

  it(`stream (${FLOW}): all source sourceFromVariavelSchema`, () => {


    const tokenOfOrigin: Record<string, string> = {
      contact_name: "{{nome}}",
      contact_first_name: "{{primeiro_nome}}",
      lead_custom: "{{lead.gancho}}",


      variavel: "{{nome}}",
    };
    expect(ORIGENS_DO_FLOW.length).toBeGreaterThan(0);

    expect(Object.keys(tokenOfOrigin).sort()).toEqual([...new Set(ORIGENS_DO_FLOW)].sort());

    for (const origin of ORIGENS_DO_FLOW) {
      const token = tokenOfOrigin[origin]!;
      const entry = catalogVariable(token);
      expect(
        entry,
        `a origem "${origin}" de ${FLOW} preenche ${token}, que não está no catálogo`,
      ).not.toBeNull();
      expect(
        entry!.disponivelEm,
        `a origem "${origin}" de ${FLOW} existe e o catálogo não lista fluxo em ${token}`,
      ).toContain("fluxo");
    }
  });

  it(`flow (${FLOW}): each source resolves the value that the catalog promises`, () => {
    const data = { nomeDoContato: "Ana Souza", camposDoNegocio: { gancho: "do bolo" } };
    const expected: { fonte: VariableSource; valor: string | null }[] = [
      { fonte: { kind: "contact_name" }, valor: "Ana Souza" },
      { fonte: { kind: "contact_first_name" }, valor: "Ana" },
      { fonte: { kind: "lead_custom", key: "gancho" }, valor: "do bolo" },
      { fonte: { kind: "lead_custom", key: "naoexiste" }, valor: null },

      { fonte: { kind: "variavel", chave: "nome" }, valor: "Ana Souza" },
      { fonte: { kind: "variavel", chave: "primeiro_nome" }, valor: "Ana" },
      { fonte: { kind: "variavel", chave: "lead.gancho" }, valor: "do bolo" },


      { fonte: { kind: "variavel", chave: "saudacao" }, valor: null },
    ];
    for (const caseValue of expected) expect(sourceValue(caseValue.fonte, data)).toBe(caseValue.valor);
  });

  it("the screens use the SAME selector, with the right font — and no list of their own", () => {
    for (const { arquivo: file, fonte: sourceOfScreen } of SCREENS_WITH_SELECTOR) {
      const text = source(file);
      expect(text, `${file} não importa o seletor único`).toMatch(
        /from "@\/components\/variables\/(SeletorDeVariavel|CampoComVariaveis)"/,
      );
      if (!text.includes("FieldWithVariables")) {
        expect(text, `${file} usa o seletor sem dizer a fonte`).toContain(
          `fonte="${sourceOfScreen}"`,
        );
      }

      expect(
        text,
        `${file} voltou a manter uma lista própria de variáveis (TEMPLATE_VARS/VARIAVEIS_DE_* com ["..."])`,
      ).not.toMatch(/const (TEMPLATE_VARS|VARIAVEIS_DE_[A-Z_]+)\s*=\s*\[/);
    }
  });

  it("every item that the selector offers comes from the catalog and really solves", () => {

    for (const screen of SCREENS_WITH_SELECTOR) {
      for (const name of variablesFor(screen.fonte as Parameters<typeof variablesFor>[0])) {
        const token = TOKEN_OF_EXEMPLO[name]!;
        const resolvido =
          screen.fonte === "campanha"
            ? render(token, VALUES, WHEN).texto
            : screen.fonte === "inbox"
              ? interpolateTemplate(token, CONTACT, NOW_INBOX)
              : renderTemplate(token, CONTEXT, undefined, NOW_INBOX);
        expect(
          resolvido,
          `o seletor de ${screen.arquivo} oferece ${name} e o motor da tela não resolve`,
        ).not.toBe(token);
      }
    }
  });
});

describe("the divergence between sources is not hidden", () => {
  it("the gaps are EXACTLY what the catalog states", () => {
    const derivadas = CATALOG_VARIABLES.flatMap((v) =>
      RESOLVERS.filter((r) => !v.disponivelEm.includes(r)).map((r) => `${v.nome}@${r}`),
    ).sort();
    const writes = KNOWN_GAPS.map((l) => `${l.variavel}@${l.fonte}`).sort();



    expect(writes).toEqual(derivadas);
  });

  it("each gap names the effect on the operator and the variable exists in the catalog", () => {
    for (const gap of KNOWN_GAPS) {
      expect(catalogVariable(TOKEN_OF_EXEMPLO[gap.variavel] ?? ""), gap.variavel).not.toBeNull();
      expect(gap.efeito.trim(), `${gap.variavel}@${gap.fonte} sem efeito escrito`).not.toBe(
        "",
      );
    }
  });

  it("in Inbox, EVERY gap there leaves literally — the token reaches the customer", () => {
    const doInbox = KNOWN_GAPS.filter((l) => l.fonte === "inbox");
    expect(doInbox.map((l) => l.variavel).sort()).toEqual(
      ["contact.*", "contato.*", "email", "lead.*", "telefone"].sort(),
    );
    for (const gap of doInbox) {
      const token = TOKEN_OF_EXEMPLO[gap.variavel]!;
      expect(interpolateTemplate(token, CONTACT, NOW_INBOX)).toBe(token);
    }
  });

  it("in automation, contact path comes out EMPTY and greeting resolves upon sending", () => {


    expect(renderTemplate("{{contato.gancho}}", CONTEXT)).toBe("");


    expect(
      KNOWN_GAPS.some((l) => l.variavel === "saudacao" && l.fonte === "automacao"),
    ).toBe(false);
    expect(renderTemplate("Bom dia, {{primeiro_nome}}! {{saudacao}}", CONTEXT)).toBe(
      "Bom dia, Ana! {{saudacao}}",
    );
    expect(
      renderTemplate("Bom dia, {{primeiro_nome}}! {{saudacao}}", CONTEXT, undefined, NOW_INBOX),
    ).toBe("Bom dia, Ana! Good afternoon");
  });

  it("in the campaign, unknown token becomes literal AND enters `desconhecidas`", () => {
    const r = render("{{telefone}}", VALUES, WHEN);
    expect(r.texto).toBe("{{telefone}}");
    expect(r.desconhecidas).toEqual(["telefone"]);
    expect(r.faltando).toEqual([]);
  });

  it("paths with MORE THAN ONE direction are declared in SENTIDOS_DIVERGENTES", () => {
    const curingasWithManySources = CATALOG_VARIABLES.filter(
      (v) => isWildcard(v.nome) && v.disponivelEm.length > 1,
    ).map((v) => v.nome);
    expect(DIVERGENT_MEANINGS.map((s) => s.variavel).sort()).toEqual(curingasWithManySources.sort());
  });

  it("`{{lead.title}}` is the most misleading divergence: same token, different values", () => {
    const declarada = DIVERGENT_MEANINGS.find((s) => s.variavel === "lead.*");
    expect(declarada, "lead.* tem mais de um sentido e não está declarado").toBeDefined();
    expect(Object.keys(declarada!.sentidoPorFonte).sort()).toEqual(["automacao", "campanha", "fluxo"]);

    expect(renderTemplate("{{lead.title}}", CONTEXT)).toBe("Negocio X");
    expect(render("{{lead.title}}", VALUES, WHEN).texto).toBe("Maria");
    expect(render("{{lead.title}}", { nome: "Ana" }, WHEN).faltando).toEqual(["lead.title"]);
  });
});

describe("what does not have a closed list is declared, not pretended", () => {
  it("proposal: resolves ANY path, and the catalog does not pretend to catalog it", () => {
    const document = replaceVariables("{{cliente.nome}} — {{valor}}", {
      cliente: { nome: "Ana" },
      valor: 10,
    });
    expect(document.textoRenderizado).toBe("Ana — 10");
    expect(catalogVariable("{{cliente.nome}}")).toBeNull();

    const declarada = OPEN_VOCABULARIES.find((v) => v.arquivo === PROPOSAL);
    expect(declarada, `${PROPOSAL} resolve variáveis e não está declarado`).toBeDefined();
    expect(declarada!.motivo.trim()).not.toBe("");
  });

  it("every declared open vocabulary points to a file that exists and explains why", () => {
    expect(OPEN_VOCABULARIES.length).toBeGreaterThan(0);
    for (const open of OPEN_VOCABULARIES) {
      expect(open.dialeto.trim()).not.toBe("");
      expect(open.motivo.trim()).not.toBe("");
      expect(() => source(open.arquivo), `${open.arquivo} não existe`).not.toThrow();
    }
  });

  it("every known source of `{{...}}` is covered or declared", () => {


    const conhecidas = [INBOX, CAMPAIGN, AUTOMATION, FLOW, SELECTOR, PROPOSAL];
    const declared = [
      ...Object.values(RESOLVER_FILES),
      ...OPEN_VOCABULARIES.map((v) => v.arquivo),
    ];
    for (const file of conhecidas) {
      expect(() => source(file), `${file} sumiu do repositório`).not.toThrow();
      expect(
        declared,
        `${file} não está nem coberto por um resolvedor nem declarado em VOCABULARIOS_ABERTOS`,
      ).toContain(file);
    }
  });
});

describe("the field roots", () => {
  it("each catalog root is accepted by the source that uses it", () => {
    expect(RAIZES_DA_CAMPANHA).toEqual(["lead", "contato"]);
    for (const root of VARIABLE_FIELD_ROOTS) {
      const entry = catalogVariable(`{{${root}.campo}}`);
      expect(entry, `{{${root}.campo}} não está no catálogo`).not.toBeNull();
      expect(entry!.nome).toBe(`${root}${WILDCARD_SUFFIX}`);
    }

    expect(render("{{lead}}", VALUES, WHEN).desconhecidas).toEqual(["lead"]);
    expect(catalogVariable("{{lead}}")).toBeNull();
  });

  it("`contact.*` is just for automation, `contato.*` is just for the campaign — and the catalog says", () => {
    expect(catalogVariable("{{contact.phone_number}}")!.disponivelEm).toEqual(["automacao"]);
    expect(catalogVariable("{{contato.gancho}}")!.disponivelEm).toEqual(["campanha"]);
  });
});

describe("the form of the catalog", () => {
  it("every entry has name, description, example and origin — no empty fields", () => {
    for (const v of CATALOG_VARIABLES) {
      expect(v.nome).not.toBe("");
      expect(v.descricao.trim()).not.toBe("");
      expect(v.exemplo.trim()).not.toBe("");
      expect(v.origem.fonte.trim()).not.toBe("");
      expect(v.origem.regra.trim()).not.toBe("");
      expect(v.disponivelEm.length).toBeGreaterThan(0);
    }
  });

  it("unique name, wildcard only in known roots, closed key in [a-z_]", () => {
    const names = CATALOG_VARIABLES.map((v) => v.nome);
    expect(new Set(names).size).toBe(names.length);

    for (const v of CATALOG_VARIABLES) {
      if (isWildcard(v.nome)) {
        expect(VARIABLE_FIELD_ROOTS as readonly string[]).toContain(
          v.nome.slice(0, -WILDCARD_SUFFIX.length),
        );
      } else {
        expect(v.nome).toMatch(/^[a-z][a-z_]*$/);
      }
    }
  });

  it("every name in the catalog has an example of a token (otherwise the tests above check less)", () => {
    expect(Object.keys(TOKEN_OF_EXEMPLO).sort()).toEqual([...catalogNames()].sort());
  });

  it("the catalog is pure data: no imports, no React, no resolvers", () => {
    const text = readFileSync(CATALOG, "utf8");
    expect(text).not.toMatch(/^\s*import\s/m);
    expect(text).not.toMatch(/from\s+"react/m);
    expect(text).not.toMatch(/export\s+function\s+(resolver|renderizar|interpolar)\b/);
  });


  it("every root of every source is cataloged and every source in the catalog is known", () => {
    expect([...RESOLVERS].sort()).toEqual(["automacao", "campanha", "fluxo", "inbox"]);
    const sourcesUsed = new Set(CATALOG_VARIABLES.flatMap((v) => v.disponivelEm));
    expect([...sourcesUsed].sort()).toEqual([...RESOLVERS].sort());
  });

  it("normalizes token as the operator writes and as the engine reads", () => {
    expect(normalizeToken("{{ NOME }}")).toBe("nome");
    expect(normalizeToken('{{nome|"aluno"}}')).toBe("nome");
    expect(normalizeToken("{{lead.custom_fields.gancho}}")).toBe("lead.*");
    expect(normalizeToken("{{contact.custom_fields.gancho}}")).toBe("contact.*");
    expect(catalogVariable("{{ Primeiro_Nome }}")?.nome).toBe("primeiro_nome");
  });
});

describe("the variables unique to each source", () => {
  it("Inbox only has the greeting outside of four — and it is the only", () => {


    expect(exclusiveEntriesFor("inbox")).toEqual(["saudacao"]);
  });

  it("campaign, automation and flow have theirs, and these are", () => {
    expect([...exclusiveEntriesFor("campanha")].sort()).toEqual(
      ["contato.*", "lead.*", "saudacao"].sort(),
    );
    expect([...exclusiveEntriesFor("automacao")].sort()).toEqual(
      ["contact.*", "email", "lead.*", "saudacao", "telefone"].sort(),
    );
    expect([...exclusiveEntriesFor("fluxo")].sort()).toEqual(["lead.*"].sort());
  });

  it("`saudacao` is the only closed key in the campaign besides the universal one — and now it is one of the three", () => {
    expect(exclusiveEntriesFor("campanha").filter((v) => !isWildcard(v))).toEqual(["saudacao"]);


    expect([...catalogVariable("{{saudacao}}")!.disponivelEm].sort()).toEqual([
      "automacao",
      "campanha",
      "inbox",
    ]);
  });
});
