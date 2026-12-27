// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EventRow } from "@/lib/event-log/dispatcher";
import type { CountryProfile } from "@/lib/legal/country-profile";


const PII = {
  nome: "Maria Souza",
  email: "maria@exemplo.com",
  telefone: "+55 11 98888-7777",
  cpf: "529.982.247-25",
} as const;

const ORG = "0657c000-0000-4000-8000-000000000009";
const ORDER = "0657c000-2222-4000-8000-000000000009";
const CONTACT = "0657c000-1111-4000-8000-000000000009";

const h = vi.hoisted(() => {
  const state = {

    pais: "PT",

    dpoDaOrganizacao: "dpo@loja.exemplo" as string | null,

    dpoDaInstalacao: null as string | null,

    contatoEmail: "" as string | null,

    eventos: [] as string[],

    uploads: [] as Array<{ bucket: string; path: string; corpo: Buffer }>,

    atualizacoes: [] as Array<Record<string, unknown>>,
  };


  function create() {
    const answerByTable: Record<string, { data: unknown; error: unknown }> = {
      contacts: { data: { email: state.contatoEmail }, error: null },
      organizations: {
        data: {
          legal_name: "Loja Exemplo LTDA",
          display_name: "Loja Exemplo",
          cnpj: "12.345.678/0001-90",
          dpo_email: state.dpoDaOrganizacao,
          timezone: "America/Sao_Paulo",
        },
        error: null,
      },
      lgpd_requests: { data: null, error: null },
    };
    return {
      from(table: string) {
        const answer = () => answerByTable[table] ?? { data: null, error: null };
        const chain: Record<string, unknown> = {
          select: (columns?: string) => {
            state.eventos.push(`select:${table}:${columns ?? ""}`);
            return chain;
          },
          eq: () => chain,
          update: (payload: Record<string, unknown>) => {
            state.eventos.push(`update:${table}`);
            if (table === "lgpd_requests") state.atualizacoes.push(payload);
            return chain;
          },
          insert: () => chain,
          maybeSingle: async () => answer(),
          single: async () => answer(),

          then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
            Promise.resolve({ data: null, error: null }).then(res, rej),
        };
        return chain;
      },
      rpc: async () => {
        state.eventos.push("rpc");
        return { data: null, error: null };
      },
      storage: {
        from: (bucket: string) => ({
          upload: async (path: string, body: Buffer) => {
            state.eventos.push("upload");
            state.uploads.push({ bucket, path, corpo: body });
            return { error: null };
          },
        }),
      },
    };
  }

  return { estado: state, criar: create };
});

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.criar() }));
vi.mock("@/lib/installation/config", () => ({
  installationValue: vi.fn(async () => ({ valor: h.estado.dpoDaInstalacao })),
}));
vi.mock("@/lib/legal/country-profile", async (orig) => {
  const real = await orig<typeof import("@/lib/legal/country-profile")>();

  return {
    ...real,
    organizationProfile: vi.fn(async (): Promise<CountryProfile> => real.countryProfile(h.estado.pais)),
  };
});
vi.mock("@/lib/lgpd/repository", () => ({
  findLgpdRequest: vi.fn(async () => ({
    id: ORDER,
    organization_id: ORG,
    request_type: "redact",
    status: "received",
    attempts: 0,
    contact_id: CONTACT,
    external_customer_id: null,
    scope: "contact",
    received_at: "2026-09-10T12:00:00.000Z",
    due_at: "2026-10-05T00:00:00.000Z",


    request_payload: {
      nome: PII.nome,
      email: PII.email,
      telefone: PII.telefone,
      cpf: PII.cpf,
      execucao: {
        origem: "aprovacao_manual",
        executor: { user_id: "u1", nome: "Ana Lima", email: "ana@loja.test", papel: "administrador" },
        ip: "203.0.113.7",
        em: "2026-10-22T15:04:05.000Z",
      },
    },
  })),
  findContactByExternalId: vi.fn(async () => null),
}));
vi.mock("@/lib/lgpd/redact-cascade", () => ({
  cascadeRedactContact: vi.fn(async () => {
    h.estado.eventos.push("cascade");
    return { alreadyAnonymized: false, counts: { contacts: 1, conversations: 0, messages: 0 }, mediaPaths: [] };
  }),
}));
vi.mock("@/lib/lgpd/notice-after-delete", () => ({
  notifyDataSubjectAfterErasure: vi.fn(async () => {
    h.estado.eventos.push("aviso");
    return { enviado: true, motivo: null, mensagemId: "m1" };
  }),
}));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => {
    h.estado.eventos.push("audit");
  }),
}));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { extractPdfText } from "@/lib/ai/rag/extractors/pdf";
import { CERTIFICATE_BUCKET } from "@/lib/lgpd/issue-certificate";
import { processLgpdRedact } from "@/workers/lgpd-redact-worker";

const source = readFileSync(join(process.cwd(), "workers", "lgpd-redact-worker.ts"), "utf8");
const routeApprove = readFileSync(
  join(process.cwd(), "app", "api", "v1", "lgpd", "requests", "[id]", "approve", "route.ts"),
  "utf8",
);
const routeAttestation = readFileSync(
  join(process.cwd(), "app", "api", "v1", "lgpd", "requests", "[id]", "atestado", "route.ts"),
  "utf8",
);

const reading = source.indexOf('from("contacts")');
const cascata = source.indexOf("cascadeRedactContact({");
    const emissao = source.indexOf("issueAnonymizationCertificate(admin");

function event(): EventRow {
  return {
    id: "0657c000-3333-4000-8000-000000000009",
    organization_id: ORG,
    event_type: "lgpd.redact_received",
    entity_kind: "lgpd_request",
    entity_id: ORDER,
    payload: { request_id: ORDER, scope: "contact" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  } as EventRow;
}


function resultRecorded(): Record<string, unknown> {
  const withResult = h.estado.atualizacoes.filter((a) => "result" in a);
  expect(withResult.length, "o worker não gravou o resultado do pedido").toBeGreaterThan(0);
  return withResult.at(-1)!.result as Record<string, unknown>;
}

beforeEach(() => {
  h.estado.pais = "PT";
  h.estado.dpoDaOrganizacao = "dpo@loja.exemplo";
  h.estado.dpoDaInstalacao = null;
  h.estado.contatoEmail = PII.email;
  h.estado.eventos.length = 0;
  h.estado.uploads.length = 0;
  h.estado.atualizacoes.length = 0;
});

describe("the order in the worker", () => {
  it("reads the contact address BEFORE the cascade — and ONLY the address", () => {
    expect(reading, "o worker não lê mais o contato").toBeGreaterThan(-1);
    expect(reading, "a leitura do contato saiu de antes da cascata").toBeLessThan(cascata);
    expect(source).toContain('.select("email")');
    expect(source).not.toContain('.select("email, display_name, phone_number, custom_fields, cpf_hash")');
  });

  it("issues the certificate AFTER the cascade — never before deletion", () => {
    expect(emissao, "o worker não emite mais o atestado").toBeGreaterThan(-1);
    expect(
      emissao,
      "o atestado passou a ser emitido antes da cascata: o papel diria que apagou sem ter apagado",
    ).toBeGreaterThan(cascata);
  });

  it("the certificate is included in the RESULT of the request, not in a lost log", () => {
    expect(source).toContain("...(atestadoDoPedido ? { atestado: atestadoDoPedido } : {}),");
  });

  it("paper failure DOES NOT take down the order: it stays in `result.atestado.erro` and in the log", () => {
    expect(source).toContain("atestadoDoPedido = { erro: motivo };");
    expect(source).toContain('logger.warn("lgpd: atestado de anonimização não emitido"');


    const tryBefore = source.lastIndexOf("try {", emissao);
    expect(tryBefore, "a emissão do atestado saiu de dentro do try").toBeGreaterThan(-1);
    const catchAfter = source.indexOf("catch (erroDoAtestado)", emissao);
    expect(catchAfter, "a emissão perdeu o catch").toBeGreaterThan(emissao);
  });

  it("the notice of art. 12th continues with custody of the country — the certificate did not undo it", () => {
    expect(source).toContain("const avisaTitular = deletionOutsideBrazil(req.request_type, perfil.codigo);");
  });

  it("the country's guard precedes the reading of the contact AND the issuance of the paper (item 3 of the CR)", () => {
    const stores = source.indexOf("const avisaTitular = deletionOutsideBrazil(req.request_type, perfil.codigo);");
    const conditioned = source.indexOf("if (avisaTitular) {");
    expect(stores).toBeGreaterThan(-1);
    expect(conditioned, "nem a leitura nem a emissão estão atrás de `avisaTitular`").toBeGreaterThan(stores);
    expect(conditioned).toBeLessThan(reading);
    expect(conditioned).toBeLessThan(emissao);
  });
});

describe("the certificate DOES NOT cite law (item 2 of the CR)", () => {
  it("the access right quote left the worker", () => {


    expect(source, "o worker voltou a citar lei no atestado").not.toContain("lawCitation");
    expect(source).not.toContain("lei_citada");
    expect(source).not.toContain("lei_rotulo");
  });
});

describe("the country's guard governs attestation and contact reading — BOTH ways", () => {
  it("Portugal (warns): reads the address before the cascade, issues and records the paper", async () => {
    h.estado.pais = "PT";

    const resultLocal = await processLgpdRedact(event());

    expect(resultLocal.status).toBe("ok");

    expect(h.estado.eventos).toContain("select:contacts:email");
    expect(h.estado.eventos.indexOf("select:contacts:email")).toBeLessThan(h.estado.eventos.indexOf("cascade"));

    expect(h.estado.uploads).toHaveLength(1);
    expect(h.estado.uploads[0]!.bucket).toBe(CERTIFICATE_BUCKET);
    expect(h.estado.uploads[0]!.path).toBe(`${ORG}/${ORDER}/atestado.pdf`);
    const result = resultRecorded();
    expect(result.atestado).toMatchObject({
      algoritmo: expect.stringMatching(/^(hmac-)?sha256$/),
      codigo_curto: expect.stringMatching(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/),
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(result.art12_notice).toBe("sent");
  });

  it("Brazil (does not warn): NO contact reading, NO upload and no `atestado` in the result", async () => {
    h.estado.pais = "BR";

    const resultLocal = await processLgpdRedact(event());

    expect(resultLocal.status).toBe("ok");


    expect(h.estado.eventos.filter((e) => e.startsWith("select:contacts"))).toEqual([]);
    expect(h.estado.uploads).toEqual([]);

    const result = resultRecorded();
    expect(Object.prototype.hasOwnProperty.call(result, "atestado")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(result, "art12_notice")).toBe(false);

    expect(h.estado.eventos).toContain("cascade");
    expect(result).toMatchObject({ contact_id: CONTACT });
  });
});

describe("the copy SAVED in Storage does not carry what the anonymization erased (item 1 of the CR)", () => {
  it("the recorded bytes identify the request through the protocol — and do not include the holder", async () => {
    h.estado.pais = "PT";

    await processLgpdRedact(event());

    expect(h.estado.uploads).toHaveLength(1);
    const text = await extractPdfText(h.estado.uploads[0]!.corpo);

    expect(text).toContain(ORDER);
    expect(text).toContain("Loja Exemplo LTDA");
    expect(text.replace(/\s+/g, " ")).toContain("were ANONYMIZED in this organization's systems,");


    expect(text, "a cópia guardou o nome do titular").not.toContain(PII.nome);
    expect(text).not.toContain(PII.email);
    expect(text).not.toContain(PII.telefone);
    expect(text).not.toContain(PII.cpf);
    expect(text).not.toContain("exemplo.com");
    expect(text).not.toContain("7777");
    expect(text).not.toContain("529");

    expect(text, "a cópia voltou a imprimir o CPF mascarado").not.toMatch(/\*{3}\.\*{3}\.\*{3}-\d{2}/);
    expect(text, "a cópia voltou a imprimir o telefone mascarado").not.toMatch(/\*{4}-\d{4}/);
    expect(text, "a cópia voltou a imprimir o e-mail mascarado").not.toMatch(/\*{3}@/);

    expect(text).not.toMatch(/LGPD|RGPD|GDPR|art\.|artigo|Lei n/i);
  });
});

describe("the person in charge of the paper has the same floor as the report in art. 18, II (item 6 of the CR)", () => {
  it("without a person in charge in the organization's registry, the role contains that of the installation", async () => {
    h.estado.dpoDaOrganizacao = "   ";
    h.estado.dpoDaInstalacao = " encarregado@instalacao.test ";

    await processLgpdRedact(event());

    expect(h.estado.uploads).toHaveLength(1);
    const text = await extractPdfText(h.estado.uploads[0]!.corpo);
    expect(text).toContain("Loja Exemplo LTDA");
    expect(text, "o papel ignorou o encarregado da instalação").toContain("encarregado@instalacao.test");
  });

  it("with a person in charge in the registration, the organization's one wins over the installation's", async () => {
    h.estado.dpoDaInstalacao = "encarregado@instalacao.test";

    await processLgpdRedact(event());

    const text = await extractPdfText(h.estado.uploads[0]!.corpo);
    expect(text).toContain("dpo@loja.exemplo");
    expect(text).not.toContain("encarregado@instalacao.test");
  });
});

describe("the evidence of the act is captured where it exists: in the request", () => {
  it("the approval route records the IP, author and instant in the request", () => {
    expect(routeApprove).toContain("ip: clientIpFromHeaders(req.headers),");

    expect(routeApprove).not.toContain("user_agent");


    expect(routeApprove).toContain("deletionOutsideBrazil(request.request_type, perfil.codigo)");
    expect(routeApprove).toContain("user_id: authUser.id,");
    expect(routeApprove).toContain("execucao: evidenciaDaExecucao,");

    expect(routeApprove).not.toContain("ip: clientIpFromHeaders(req.headers)\n    },\n    metadata");
  });

  it("attestation route requires admin and sign short URL", () => {
    expect(routeAttestation).toContain('requireRole("admin"');
    expect(routeAttestation).toContain("createSignedUrl(atestado.path, EXPIRA_EM_SEGUNDOS)");
    expect(routeAttestation).toContain("EXPIRA_EM_SEGUNDOS = 900");
  });
});
