import { beforeEach, describe, expect, it, vi } from "vitest";

import { RAIZES_DO_APAGAMENTO } from "@/lib/settings/apagar-dados-operacionais";

const ORG = "22222222-2222-4222-8222-222222222222";
const OUTRA_ORG = "33333333-3333-4333-8333-333333333333";
const USER = "11111111-1111-4111-8111-111111111111";
const NOME_DA_ORG = "Clínica Bem Viver";

interface Delecao {
  tabela: string;
  filtros: Record<string, unknown>;
}

const delecoes: Delecao[] = [];
const auditadas: Array<Record<string, unknown>> = [];

let papel = "admin";
let ehPlatformAdmin = false;
let escopo: string | null = "full";
let mfaPendente = false;
let nomeNoBanco: string | null = NOME_DA_ORG;
/** Quando setado, o DELETE nesta tabela devolve erro — simula a parada no meio. */
let tabelaQueFalha: string | null = null;
/** Quantas linhas cada DELETE afirma ter apagado. */
const linhasPorTabela: Record<string, number> = {};
/** D10: arquivos "existentes" na pasta da organização no bucket `propostas`. */
let arquivosNoBucket: Array<{ name: string }> = [];
const removidosDoBucket: string[][] = [];
let listagemDoBucketFalha = false;

vi.mock("next/headers", () => ({
  headers: async () => new Map<string, string>([["x-request-id", "req-teste"]]),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async (e: Record<string, unknown>) => {
    auditadas.push(e);
  }),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: USER, is_platform_admin: ehPlatformAdmin, platform_admin_scope: ehPlatformAdmin ? escopo : null })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: NOME_DA_ORG, role: papel })),
  mfaEmDivida: vi.fn(async () => mfaPendente),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => clienteFalso() }));

function clienteFalso() {
  return {
    from(tabela: string) {
      const filtros: Record<string, unknown> = {};
      const construtor = {
        eq(coluna: string, valor: unknown) {
          filtros[coluna] = valor;
          return construtor;
        },
        delete(_opcoes?: { count?: string }) {
          const alvo = {
            eq(coluna: string, valor: unknown) {
              filtros[coluna] = valor;
              return alvo;
            },
            then(resolve: (r: unknown) => void) {
              delecoes.push({ tabela, filtros: { ...filtros } });
              if (tabelaQueFalha === tabela) {
                resolve({ count: null, error: { code: "23503", message: `falhou em ${tabela}` } });
                return;
              }
              resolve({ count: linhasPorTabela[tabela] ?? 0, error: null });
            },
          };
          return alvo;
        },
        select(_colunas: string) {
          return construtor;
        },
        async maybeSingle() {
          if (tabela !== "organizations") return { data: null, error: null };
          if (filtros.id !== ORG) return { data: null, error: null };
          return {
            data: nomeNoBanco === null ? null : { display_name: nomeNoBanco },
            error: null,
          };
        },
      };
      return construtor;
    },
    storage: {
      from(bucket: string) {
        if (bucket !== "propostas") throw new Error(`bucket inesperado: ${bucket}`);
        return {
          async list(pasta: string, options?: { limit?: number }) {
            if (listagemDoBucketFalha) return { data: null, error: { message: "falhou" } };
            if (pasta !== ORG) return { data: [], error: null };
            const limite = options?.limit ?? 100;
            return { data: arquivosNoBucket.slice(0, limite), error: null };
          },
          async remove(caminhos: string[]) {
            removidosDoBucket.push(caminhos);
            const nomes = new Set(caminhos.map((c) => c.split("/").pop()));
            arquivosNoBucket = arquivosNoBucket.filter((a) => !nomes.has(a.name));
            return { data: null, error: null };
          },
        };
      },
    },
  };
}

import { apagarDadosOperacionaisDaOrganizacao } from "@/app/actions/settings/apagarDadosOperacionaisDaOrganizacao";

beforeEach(() => {
  delecoes.length = 0;
  auditadas.length = 0;
  papel = "admin";
  ehPlatformAdmin = false;
  escopo = "full";
  mfaPendente = false;
  nomeNoBanco = NOME_DA_ORG;
  tabelaQueFalha = null;
  for (const k of Object.keys(linhasPorTabela)) delete linhasPorTabela[k];
  arquivosNoBucket = [];
  removidosDoBucket.length = 0;
  listagemDoBucketFalha = false;
});

describe("zona de perigo: o apagamento não sai da própria organização", () => {
  it("todo DELETE emitido carrega organization_id = o da SESSÃO", async () => {
    const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });

    expect(r.ok).toBe(true);
    // Sanidade da sonda: um `expect` sobre uma lista vazia passaria calado.
    expect(delecoes.length).toBe(RAIZES_DO_APAGAMENTO.length);
    expect(delecoes.length).toBeGreaterThan(0);

    const semFiltro = delecoes.filter((d) => d.filtros.organization_id !== ORG);
    expect(semFiltro.map((d) => d.tabela)).toEqual([]);
  });

  it("nenhum DELETE usa outra organização, nem mesmo por engano de variável", async () => {
    await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });
    for (const d of delecoes) {
      expect(d.filtros.organization_id).not.toBe(OUTRA_ORG);
      expect(d.filtros.organization_id).toBeTruthy();
    }
  });

  it("apaga exatamente as sete raízes declaradas — nem tabela a mais, nem a menos", async () => {
    await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });
    expect(delecoes.map((d) => d.tabela)).toEqual([
      "messages",
      "conversations",
      "calendar_appointments",
      "orders",
      "crm_proposals",
      "crm_leads",
      "contacts",
    ]);
  });

  it("contacts sai por último: as três FKs RESTRICT vêm antes dele", async () => {
    await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });
    const ordem = delecoes.map((d) => d.tabela);
    const posContacts = ordem.indexOf("contacts");
    expect(posContacts).toBeGreaterThan(-1);
    for (const restrita of ["messages", "conversations", "calendar_appointments"]) {
      expect(ordem.indexOf(restrita)).toBeGreaterThan(-1);
      expect(ordem.indexOf(restrita)).toBeLessThan(posContacts);
    }
  });

  it("nenhuma tabela que a feature promete PRESERVAR aparece no apagamento", async () => {
    await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });
    const apagadas = new Set(delecoes.map((d) => d.tabela));
    for (const preservada of [
      "organizations",
      "user_organizations",
      "crm_pipelines",
      "crm_stages",
      "ai_agents",
      "ai_provider_credentials",
      "channel_sessions",
      "api_tokens",
      "api_audit_log",
      "lgpd_requests",
    ]) {
      expect(apagadas.has(preservada)).toBe(false);
    }
  });
});

describe("zona de perigo: quem pode puxar o gatilho", () => {
  for (const papelSemPoder of ["agent", "viewer", "manager"]) {
    it(`${papelSemPoder} recebe forbidden_role e não emite DELETE nenhum`, async () => {
      papel = papelSemPoder;
      const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });
      expect(r).toEqual({ ok: false, error: "forbidden_role" });
      expect(delecoes).toEqual([]);
      expect(auditadas).toEqual([]);
    });
  }

  it("sessão com fator de MFA pendente não apaga nada", async () => {
    mfaPendente = true;
    const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });
    expect(r).toEqual({ ok: false, error: "mfa_required" });
    expect(delecoes).toEqual([]);
  });

  it("platform admin passa mesmo sem papel de admin no tenant", async () => {
    papel = "viewer";
    ehPlatformAdmin = true;
    const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });
    expect(r.ok).toBe(true);
    expect(delecoes.length).toBe(RAIZES_DO_APAGAMENTO.length);
  });

  it("platform admin SÓ LEITURA que é viewer na empresa não apaga nada", async () => {
    papel = "viewer";
    ehPlatformAdmin = true;
    escopo = "support_readonly";
    const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });
    expect(r).toEqual({ ok: false, error: "forbidden_role" });
    expect(delecoes).toEqual([]);
    expect(auditadas).toEqual([]);
  });
});

describe("zona de perigo: a confirmação é conferida no SERVIDOR", () => {
  it("nome errado não apaga nada, mesmo com papel de admin", async () => {
    const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: "Clinica Bem Viver" });
    expect(r).toEqual({ ok: false, error: "confirmacao_nao_confere" });
    expect(delecoes).toEqual([]);
  });

  it("string vazia é recusada antes de tocar no banco", async () => {
    const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: "   " });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("confirmacao_nao_confere");
    expect(delecoes).toEqual([]);
  });

  it("o nome conferido é o do BANCO — trocá-lo lá derruba a confirmação antiga", async () => {
    nomeNoBanco = "Outro Nome Ltda";
    const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });
    expect(r).toEqual({ ok: false, error: "confirmacao_nao_confere" });
    expect(delecoes).toEqual([]);

    const certo = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: "Outro Nome Ltda" });
    expect(certo.ok).toBe(true);
  });
});

describe("zona de perigo: o apagamento deixa rastro", () => {
  it("audita org.dados_operacionais_apagados com as contagens", async () => {
    linhasPorTabela.messages = 12;
    linhasPorTabela.contacts = 3;
    const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });

    expect(r.ok).toBe(true);
    if (r.ok) expect(r.counts).toMatchObject({ messages: 12, contacts: 3 });
    expect(auditadas.length).toBe(1);
    expect(auditadas[0]).toMatchObject({
      action: "org.dados_operacionais_apagados",
      organizationId: ORG,
      actorUserId: USER,
      bypassedRls: true,
    });
    expect((auditadas[0]!.metadata as { counts: Record<string, number> }).counts.messages).toBe(12);
  });

  it("parada no meio audita o que JÁ foi apagado — não some com a contagem parcial", async () => {
    linhasPorTabela.messages = 7;
    linhasPorTabela.conversations = 2;
    tabelaQueFalha = "crm_leads";

    const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("db_error");
    // `contacts` vem depois de `crm_leads`: a parada precisa ser antes dele,
    // senão o teste não estaria exercitando parada nenhuma.
    expect(delecoes.map((d) => d.tabela)).not.toContain("contacts");
    expect(auditadas.length).toBe(1);
    const meta = auditadas[0]!.metadata as { counts: Record<string, number>; falhou_em?: string };
    expect(meta.counts.messages).toBe(7);
    expect(meta.falhou_em).toBe("crm_leads");
  });
});

describe("zona de perigo: D10 — os PDFs de proposta somem junto (bucket `propostas`)", () => {
  it("limpa a pasta da organização no bucket e audita a contagem", async () => {
    arquivosNoBucket = [{ name: "p1.pdf" }, { name: "p2.pdf" }];
    const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });

    expect(r.ok).toBe(true);
    expect(removidosDoBucket).toEqual([[`${ORG}/p1.pdf`, `${ORG}/p2.pdf`]]);
    const meta = auditadas[0]!.metadata as { pdfs_removidos: number };
    expect(meta.pdfs_removidos).toBe(2);
  });

  it("mais de 100 arquivos: pagina a listagem e remove TODOS (I7)", async () => {
    arquivosNoBucket = Array.from({ length: 137 }, (_, i) => ({ name: `p${i}.pdf` }));
    const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });

    expect(r.ok).toBe(true);
    const totalRemovido = removidosDoBucket.flat().length;
    expect(totalRemovido).toBe(137);
    const meta = auditadas[0]!.metadata as { pdfs_removidos: number };
    expect(meta.pdfs_removidos).toBe(137);
  });

  it("pasta vazia: nao chama remove, pdfs_removidos = 0", async () => {
    arquivosNoBucket = [];
    const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });

    expect(r.ok).toBe(true);
    expect(removidosDoBucket).toEqual([]);
    const meta = auditadas[0]!.metadata as { pdfs_removidos: number };
    expect(meta.pdfs_removidos).toBe(0);
  });

  it("listagem do bucket falha: o reset dos dados nao falha por causa disso", async () => {
    arquivosNoBucket = [{ name: "p1.pdf" }];
    listagemDoBucketFalha = true;
    const r = await apagarDadosOperacionaisDaOrganizacao({ confirmNome: NOME_DA_ORG });

    expect(r.ok).toBe(true);
    expect(removidosDoBucket).toEqual([]);
  });
});
