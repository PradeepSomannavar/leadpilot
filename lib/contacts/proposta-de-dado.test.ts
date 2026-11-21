import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { CAMPOS_PROPONIVEIS, proporDadoDoContato, valorAceitavel } from "./proposta-de-dado";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ data: null, error: null }) }),
}));

const DIR_MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const BASELINE = join(process.cwd(), "supabase", "baseline.sql");

function vocabularioFinal(texto: string, constraint: string): string[] {
  const blocos = [
    ...texto.matchAll(
      new RegExp(`${constraint}\\s+check\\s*\\(([\\s\\S]{0,400}?)\\)\\s*;`, "gi"),
    ),
  ];
  const ultimo = blocos.at(-1)?.[1] ?? "";
  const literais = [...ultimo.matchAll(/'([a-z_0-9]+)'/g)].map((m) => m[1]!);
  return [...new Set(literais)];
}

const CONSTR = "contact_field_proposals_campo_check";

function textoDaCadeia(): string {
  const arquivos = readdirSync(DIR_MIGRATIONS)
    .filter((a) => a.endsWith(".sql"))
    .sort(); // prefixo é timestamp de largura fixa: ordem lexicográfica = ordem de aplicação
  return arquivos.map((a) => readFileSync(join(DIR_MIGRATIONS, a), "utf8")).join("\n");
}

describe("a lista do código e a do banco são a MESMA fronteira", () => {
  it("a cadeia de migrations aceita tudo que o código deixa propor", () => {
    const banco = vocabularioFinal(textoDaCadeia(), CONSTR);
    expect(banco, "o CHECK da cadeia não aceita o que o código propõe — a proposta morreria em 23514").toEqual(
      [...CAMPOS_PROPONIVEIS],
    );
  });

  it("o baseline (o que o kit self-host aplica) aceita tudo que o código deixa propor", () => {
    const banco = vocabularioFinal(readFileSync(BASELINE, "utf8"), CONSTR);
    expect(banco, "o baseline ficou para trás da cadeia: a VPS de quem instala recusaria o nascimento").toEqual(
      [...CAMPOS_PROPONIVEIS],
    );
  });
});

describe("o nascimento é um dado proponível, e tem forma", () => {
  it("entra na lista fechada de campos", () => {
    expect(CAMPOS_PROPONIVEIS).toContain("birthdate");
  });

  it("aceita a MESMA forma que a coluna e o PATCH aceitam: AAAA-MM-DD", () => {
    expect(valorAceitavel("birthdate", "1990-09-14")).toBe(true);
    // Bissexto de verdade: 2024 teve 29 de fevereiro.
    expect(valorAceitavel("birthdate", "2024-02-29")).toBe(true);
  });

  it("recusa o que tem forma de data mas não É data — o cron não acionaria", () => {
    expect(valorAceitavel("birthdate", "1990-02-30")).toBe(false);
    expect(valorAceitavel("birthdate", "2023-02-29")).toBe(false);
    expect(valorAceitavel("birthdate", "1990-13-01")).toBe(false);
  });

  it("recusa a data no formato que a tela NÃO grava e o brasilinho comum", () => {
    expect(valorAceitavel("birthdate", "14/09/1990")).toBe(false);
    expect(valorAceitavel("birthdate", "14-09-1990")).toBe(false);
    expect(valorAceitavel("birthdate", "14 de setembro de 1990")).toBe(false);
  });

  it("recusa o nascimento que ainda vai acontecer", () => {
    expect(valorAceitavel("birthdate", "2999-01-01")).toBe(false);
  });
});

type Linha = Record<string, unknown>;

function dbFalso(contato: Linha | null) {
  const inseridas: Linha[] = [];
  const db = {
    from(tabela: string) {
      if (tabela === "contacts") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: contato, error: null }),
              }),
            }),
          }),
        };
      }
      return {
        insert: (linha: Linha) => {
          inseridas.push(linha);
          return {
            select: () => ({ single: async () => ({ data: { id: "proposta-1" }, error: null }) }),
          };
        },
      };
    },
  };
  return { db: db as unknown as SupabaseClient, inseridas };
}

const ORG = "9a0b7e00-0000-4000-8000-000000000001";
const CONTATO = "b1a0b7e0-0000-4000-8000-000000000002";
/** O negócio ABERTO da pessoa — onde a atividade do telefone é pendurada. */
const LEAD = "c2b0b7e0-0000-4000-8000-000000000003";
const PIPELINE = "d3b0b7e0-0000-4000-8000-000000000004";

describe("propor nascimento", () => {
  it("cria a linha na fila sem tocar no cadastro", async () => {
    const { db, inseridas } = dbFalso({
      id: CONTATO,
      is_anonymized: false,
      email: null,
      name: null,
      phone_number: null,
      birthdate: null,
    });

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTATO,
      campo: "birthdate",
      valor: "1990-09-14",
      trecho: "nasci em 14 de setembro de 1990",
    });

    expect(r.criada, JSON.stringify(r)).toBe(true);
    expect(inseridas).toHaveLength(1);
    expect(inseridas[0]).toMatchObject({
      campo: "birthdate",
      valor_proposto: "1990-09-14",
      valor_anterior: null,
      organization_id: ORG,
      contact_id: CONTATO,
    });
  });

  it("o valor IGUAL ao que já está gravado não vira proposta — nada a decidir", async () => {
    const { db, inseridas } = dbFalso({
      id: CONTATO,
      is_anonymized: false,
      email: null,
      name: null,
      phone_number: null,
      birthdate: "1990-09-14",
    });

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTATO,
      campo: "birthdate",
      valor: " 1990-09-14 ",
    });

    expect(r).toEqual({ criada: false, motivo: "valor_igual_ao_atual" });
    expect(inseridas).toHaveLength(0);
  });

  it("a forma errada é recusada ANTES de a linha existir", async () => {
    const { db, inseridas } = dbFalso({ id: CONTATO, is_anonymized: false, birthdate: null });

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTATO,
      campo: "birthdate",
      valor: "14/09/1990",
    });

    expect(r).toEqual({ criada: false, motivo: "valor_invalido" });
    expect(inseridas).toHaveLength(0);
  });
});

function dbDeTelefone(
  contato: Linha,
  opcao: {
    linhasAtualizadas?: number;
    erroNoUpdate?: { code?: string; message: string };
    settings?: unknown;
    leads?: Linha[];
  } = {},
) {
  const inseridas: Linha[] = [];
  const atualizacoes: Array<{ patch: Linha; filtros: Record<string, unknown> }> = [];
  const atividades: Linha[] = [];

  const db = {
    from(tabela: string) {
      if (tabela === "contacts") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: contato, error: null }),
              }),
            }),
          }),
          update: (patch: Linha) => {
            const filtros: Record<string, unknown> = {};
            const cadeia = {
              eq: (coluna: string, valor: unknown) => {
                filtros[coluna] = valor;
                return cadeia;
              },
              is: (coluna: string, valor: unknown) => {
                filtros[`${coluna} IS`] = valor;
                return cadeia;
              },
              select: async () => {
                atualizacoes.push({ patch, filtros });
                if (opcao.erroNoUpdate) return { data: null, error: opcao.erroNoUpdate };
                const travou = filtros["phone_number IS"] === null;
                const linhas = travou ? (opcao.linhasAtualizadas ?? 1) : 0;
                return { data: linhas > 0 ? [{ id: contato.id }] : [], error: null };
              },
            };
            return cadeia;
          },
        };
      }
      // O INTERRUPTOR (#2593): `lerTelefoneDeFichaVazia` lê a organização.
      if (tabela === "organizations") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { settings: opcao.settings ?? null }, error: null }),
            }),
          }),
        };
      }
      // O ROTEAMENTO contato→negócio do rastro: um negócio ABERTO da pessoa e
      // o funil padrão da organização.
      if (tabela === "crm_leads") {
        return {
          select: () => ({
            eq: () => ({
              eq: async () => ({
                data:
                  opcao.leads ??
                  [
                    {
                      id: LEAD,
                      organization_id: ORG,
                      pipeline_id: PIPELINE,
                      status: "open",
                      last_activity_at: null,
                      created_at: "2026-10-01T00:00:00.000Z",
                    },
                  ],
                error: null,
              }),
            }),
          }),
        };
      }
      if (tabela === "crm_pipelines") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({ data: { id: PIPELINE }, error: null }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (tabela === "crm_lead_activities") {
        return {
          insert: (linha: Linha) => {
            atividades.push(linha);
            return { error: null };
          },
        };
      }
      return {
        insert: (linha: Linha) => {
          inseridas.push(linha);
          return {
            select: () => ({ single: async () => ({ data: { id: "proposta-1" }, error: null }) }),
          };
        },
      };
    },
  };
  return { db: db as unknown as SupabaseClient, inseridas, atualizacoes, atividades };
}

const FICHA_VAZIA: Linha = {
  id: CONTATO,
  is_anonymized: false,
  email: null,
  name: null,
  phone_number: null,
  birthdate: null,
  consent: { marketing: { granted: true, granted_at: "2026-01-01T00:00:00.000Z" } },
};

const OPCAO_LIGADA = { crm: { cliente_pela_agenda: false, telefone_de_ficha_vazia: true } };
/** O jsonb de quem DESLIGOU depois de ter ligado. */
const OPCAO_DESLIGADA = { crm: { telefone_de_ficha_vazia: false } };

describe("#2593: o telefone informado pelo cliente", () => {
  it("caso 1 — ficha SEM telefone com a opção LIGADA: grava sozinho em E.164, sem nascer proposta", async () => {
    const { db, inseridas, atualizacoes, atividades } = dbDeTelefone(
      { ...FICHA_VAZIA },
      { settings: OPCAO_LIGADA },
    );

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTATO,
      campo: "phone_number",
      valor: "(11) 99999-8888",
      trecho: "meu número é (11) 99999-8888",
    });

    // O desfecho é ESCRITA, não fila — é o que a issue pede.
    expect(r).toEqual({ criada: false, motivo: "aplicado_automaticamente", telefone: "+5511999998888" });
    expect(inseridas, "nada entra na fila de propostas quando o telefone já foi gravado").toHaveLength(0);

    expect(atualizacoes).toHaveLength(1);
    const { patch, filtros } = atualizacoes[0]!;
    expect(patch.phone_number).toBe("+5511999998888");
    // A TRAVA: sem `phone_number IS null` no UPDATE, este código seria capaz de
    // sobrescrever um número que entrou entre a leitura e a escrita.
    expect(filtros).toMatchObject({ organization_id: ORG, id: CONTATO, "phone_number IS": null });
    // A base legal gravada no mesmo ato, em merge — `marketing` sobrevive.
    expect(patch.consent).toMatchObject({
      marketing: { granted: true, granted_at: "2026-01-01T00:00:00.000Z" },
      transactional: {
        granted: true,
        granted_at: expect.any(String),
        source: expect.stringContaining("applied automatically"),
      },
    });
  });

  it("caso 1b — opção DESLIGADA (instalação nova, sem a chave): o telefone vira PROPOSTA, como hoje", async () => {
    const { db, inseridas, atualizacoes, atividades } = dbDeTelefone({ ...FICHA_VAZIA }, { settings: {} });

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTATO,
      campo: "phone_number",
      valor: "(11) 99999-8888",
      trecho: "meu número é (11) 99999-8888",
    });

    expect(r.criada, JSON.stringify(r)).toBe(true);
    expect(atualizacoes, "desligada, o cadastro NÃO pode ser tocado").toHaveLength(0);
    expect(inseridas, "o dado ouvido segue PROPOSTO — é a regra da spec 17 §4b").toHaveLength(1);
    expect(inseridas[0]).toMatchObject({
      campo: "phone_number",
      valor_proposto: "+11999998888",
      organization_id: ORG,
      contact_id: CONTATO,
    });
    expect(atividades, "proposta não gera rastro de gravação automática").toHaveLength(0);
  });

  it("caso 1c — opção DESLIGADA de forma explícita: continua propondo", async () => {
    const { db, inseridas, atualizacoes } = dbDeTelefone(
      { ...FICHA_VAZIA },
      { settings: OPCAO_DESLIGADA },
    );

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTATO,
      campo: "phone_number",
      valor: "(11) 99999-8888",
    });

    expect(r.criada, JSON.stringify(r)).toBe(true);
    expect(atualizacoes).toHaveLength(0);
    expect(inseridas).toHaveLength(1);
  });

  it("o RASTRO na linha do tempo: com a opção ligada, a atividade do número aplicado nasce", async () => {
    const { db, atividades } = dbDeTelefone({ ...FICHA_VAZIA }, { settings: OPCAO_LIGADA });

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTATO,
      campo: "phone_number",
      valor: "(11) 99999-8888",
      trecho: "meu número é (11) 99999-8888",
    });

    expect(r).toEqual({
      criada: false,
      motivo: "aplicado_automaticamente",
      telefone: "+5511999998888",
    });
    expect(atividades, "a gravação automática precisa deixar rastro na timeline").toHaveLength(1);
    const a = atividades[0]!;
    // O tipo é o rótulo que a tela renderiza (`ACTIVITY_LABELS`), e o contato é
    // o do turno — é por `contact_id` que a timeline do contato encontra a linha.
    expect(a.type).toBe("contact_field_auto_applied");
    expect(a.contact_id).toBe(CONTATO);
    expect(a.lead_id).toBe(LEAD);
    expect(a.organization_id).toBe(ORG);
    // O NÚMERO legível para quem opera: é o que a issue pede que apareça.
    expect(String(a.reason)).toContain("+5511999998888");
    expect(a.payload).toMatchObject({ campo: "phone_number", telefone: "+5511999998888" });
    // O TRECHO que o cliente escreveu mora AQUI, e não na auditoria: esta
    // linha a anonimização limpa; a auditoria ela não alcança.
    expect(a.payload).toMatchObject({ trecho: "meu número é (11) 99999-8888" });
  });

  it("sem negócio aberto não há linha possível — e a ausência não derruba a gravação", async () => {
    const { db, atualizacoes, atividades } = dbDeTelefone(
      { ...FICHA_VAZIA },
      { settings: OPCAO_LIGADA, leads: [] },
    );

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTATO,
      campo: "phone_number",
      valor: "(11) 99999-8888",
    });

    expect(r).toEqual({ criada: false, motivo: "aplicado_automaticamente", telefone: "+5511999998888" });
    expect(atualizacoes, "a ficha foi gravada mesmo sem negócio para pendurar o rastro").toHaveLength(1);
    expect(atividades).toHaveLength(0);
  });

  it("caso 2 — valor que não vira E.164: nada é gravado no cadastro", async () => {
    // Curto demais: recusado pela régua da própria proposta, nem chega à escrita.
    const curto = dbDeTelefone({ ...FICHA_VAZIA }, { settings: OPCAO_LIGADA });
    const r1 = await proporDadoDoContato(curto.db, {
      organizationId: ORG,
      contactId: CONTATO,
      campo: "phone_number",
      valor: "123",
    });
    expect(r1).toEqual({ criada: false, motivo: "valor_invalido" });
    expect(curto.atualizacoes, "valor inválido não pode encostar em contacts").toHaveLength(0);
    expect(curto.inseridas).toHaveLength(0);

    const semDdi = dbDeTelefone({ ...FICHA_VAZIA }, { settings: OPCAO_LIGADA });
    const r2 = await proporDadoDoContato(semDdi.db, {
      organizationId: ORG,
      contactId: CONTATO,
      campo: "phone_number",
      valor: "12345678",
    });
    expect(r2.criada, JSON.stringify(r2)).toBe(true);
    expect(semDdi.atualizacoes, "sem DDI não há gravação automática").toHaveLength(0);
    expect(semDdi.inseridas).toHaveLength(1);
  });

  it("caso 3 — ficha JÁ COM telefone: o número existente não é sobrescrito", async () => {
    const { db, inseridas, atualizacoes } = dbDeTelefone(
      {
        ...FICHA_VAZIA,
        phone_number: "+551133334444",
      },
      { settings: OPCAO_LIGADA },
    );

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTATO,
      campo: "phone_number",
      valor: "(11) 99999-8888",
      trecho: "agora é outro número",
    });

    // Trocar telefone continua sendo decisão humana: nasce proposta, com o
    // `valor_anterior` de quem decidiu ver os dois lados.
    expect(r.criada, JSON.stringify(r)).toBe(true);
    expect(atualizacoes, "nenhum UPDATE sai daqui — sobrescrever é o defeito").toHaveLength(0);
    expect(inseridas).toHaveLength(1);
    expect(inseridas[0]).toMatchObject({
      campo: "phone_number",
      valor_anterior: "+551133334444",
      organization_id: ORG,
      contact_id: CONTATO,
    });
  });

  it("o UPDATE que não casa linha vira PROPOSTA — a informação não se perde e nada é sobrescrito", async () => {
    // Corrida: alguém preencheu o número entre a leitura e a escrita (0 linhas
    // casadas). A trava do `is("phone_number", null)` fez o banco recusar…
    const corrida = dbDeTelefone({ ...FICHA_VAZIA }, { settings: OPCAO_LIGADA, linhasAtualizadas: 0 });
    const r1 = await proporDadoDoContato(corrida.db, {
      organizationId: ORG,
      contactId: CONTATO,
      campo: "phone_number",
      valor: "(11) 99999-8888",
    });
    expect(r1.criada, JSON.stringify(r1)).toBe(true);
    expect(corrida.inseridas, "sem linha gravada, o número continua como proposta").toHaveLength(1);

    const duplicado = dbDeTelefone(
      { ...FICHA_VAZIA },
      {
        settings: OPCAO_LIGADA,
        erroNoUpdate: { code: "23505", message: "duplicate key value violates unique constraint" },
      },
    );
    const r2 = await proporDadoDoContato(duplicado.db, {
      organizationId: ORG,
      contactId: CONTATO,
      campo: "phone_number",
      valor: "(11) 99999-8888",
    });
    expect(r2.criada, JSON.stringify(r2)).toBe(true);
    expect(duplicado.inseridas).toHaveLength(1);
  });
});
