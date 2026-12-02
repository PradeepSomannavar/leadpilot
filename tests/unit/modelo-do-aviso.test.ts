import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import {
  TETO_DO_VALOR_DO_MODELO,
  avaliarModeloDoAviso,
  carregarModeloDoAviso,
  modelosDoAvisoDaConexao,
  umaLinhaParaOModelo,
  type LinhaDoModelo,
} from "@/lib/escalacao/modelo-do-aviso";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const OTHER_CHANNEL = "33333333-3333-4333-8333-333333333333";

const BODY_ONE = "🔔 Aviso do CRM\n\n{{1}}\n\nAbra o CRM para ver o detalhe.";

function row(over: Partial<LinhaDoModelo> = {}): LinhaDoModelo {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    name: "aviso_da_equipe",
    language: "pt_BR",
    status: "APPROVED",
    components: [{ type: "BODY", text: BODY_ONE }],
    parameter_format: "POSITIONAL",
    ...over,
  };
}

describe("aLineForTheModel — the warning fits in a variable", () => {
  it("each line becomes a section, without breaks, tabs or spaces in series", () => {
    const output = umaLinhaParaOModelo(
      "Resumo do lead para a equipe\nRegra: Formulário\n\nCliente:\tMaria\nTelefone:      +5531900000000",
    );
    expect(output).toBe(
      "Resumo do lead para a equipe · Regra: Formulário · Cliente: Maria · Telefone: +5531900000000",
    );

    expect(output).not.toMatch(/[\n\r\t]/);
    expect(output).not.toMatch(/ {5,}/);
  });

  it("text that already fits comes out in one piece", () => {
    expect(umaLinhaParaOModelo("Lead novo")).toBe("Lead novo");
  });

  it("long text respects the ceiling and the LINK comes out in one piece, at the end", () => {
    const link = "https://crm.exemplo.com.br/app/leads/55555555-5555-4555-8555-555555555555";
    const text = `${"Detalhe comprido do caso. ".repeat(60)}\nOutra linha\nAbrir negócio: ${link}`;
    const output = umaLinhaParaOModelo(text);
    expect(output.length).toBeLessThanOrEqual(TETO_DO_VALOR_DO_MODELO);
    expect(output.endsWith(`Abrir negócio: ${link}`)).toBe(true);
    expect(output).toContain("…");
  });

  it("a tight ceiling never gives back more than the ceiling", () => {
    const output = umaLinhaParaOModelo("primeira linha bem longa\nsegunda\nterceira", 20);
    expect(output.length).toBeLessThanOrEqual(20);
  });
});

describe("evaluateModeloDoAviso — which model fits", () => {
  it("approved, with a variable in the body: it works, and the key is that of the variable", () => {
    const r = avaliarModeloDoAviso(row());
    expect(r).toEqual({
      ok: true,
      modelo: expect.objectContaining({ name: "aviso_da_equipe", language: "pt_BR", chave: "1", corpo: BODY_ONE }),
    });
  });

  it("in named format, the key is the NAME of the variable", () => {
    const r = avaliarModeloDoAviso(
      row({ parameter_format: "NAMED", components: [{ type: "BODY", text: "Aviso: {{texto}} — fim" }] }),
    );
    expect(r.ok && r.modelo.chave).toBe("texto");
  });

  it("under review, rejected or paused: not suitable", () => {
    for (const status of ["PENDING", "REJECTED", "PAUSED", "DISABLED"]) {
      expect(avaliarModeloDoAviso(row({ status })), status).toEqual({ ok: false, motivo: "nao_aprovado" });
    }
  });

  it("two variables, none, or variable outside the body: not useful", () => {
    const cases: Array<[string, unknown]> = [
      ["duas no corpo", [{ type: "BODY", text: "Oi {{1}}, aviso: {{2}}." }]],
      ["nenhuma", [{ type: "BODY", text: "Tem aviso novo no CRM." }]],
      [
        "uma no cabeçalho e uma no corpo",
        [
          { type: "HEADER", format: "TEXT", text: "Aviso {{1}}" },
          { type: "BODY", text: "Detalhe: {{1}}." },
        ],
      ],
      [
        "uma no corpo e uma no botão",
        [
          { type: "BODY", text: "Detalhe: {{1}}." },
          { type: "BUTTONS", buttons: [{ type: "URL", text: "Open", url: "https://crm.exemplo.com.br/{{1}}" }] },
        ],
      ],
    ];
    for (const [name, components] of cases) {
      expect(avaliarModeloDoAviso(row({ components })), name).toEqual({ ok: false, motivo: "variaveis" });
    }
  });

  it("quick response button, without variable, does not get in the way", () => {
    const r = avaliarModeloDoAviso(
      row({
        components: [
          { type: "BODY", text: BODY_ONE },
          { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Vi" }] },
        ],
      }),
    );
    expect(r.ok).toBe(true);
  });
});


function dbFake(tables: Record<string, Array<Record<string, unknown>>>): SupabaseClient {
  function builder(name: string) {
    const filters: Array<(l: Record<string, unknown>) => boolean> = [];
    const rows = () => (tables[name] ?? []).filter((l) => filters.every((f) => f(l)));
    const q = {
      select: () => q,
      order: () => q,
      eq: (col: string, val: unknown) => {
        filters.push((l) => l[col] === val);
        return q;
      },
      is: (col: string, val: unknown) => {
        filters.push((l) => (l[col] ?? null) === val);
        return q;
      },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve: (v: { data: unknown; error: null }) => unknown) =>
        Promise.resolve({ data: rows(), error: null }).then(resolve),
    };
    return q;
  }
  return { from: (name: string) => builder(name) } as unknown as SupabaseClient;
}

const TEMPLATE_OF_CONNECTION = { ...row(), organization_id: ORG, channel_session_id: CHANNEL, waba_id: "conta-1" };

describe("loadNoticeModel — the model is from this organization and this connection", () => {
  const tables = {
    meta_templates: [
      TEMPLATE_OF_CONNECTION,
      {
        ...row({ id: "55555555-5555-4555-8555-555555555555", name: "de_outro_numero" }),
        organization_id: ORG,
        channel_session_id: OTHER_CHANNEL,
        waba_id: "conta-2",
      },
      {
        ...row({ id: "66666666-6666-4666-8666-666666666666", name: "de_outra_org" }),
        organization_id: OTHER_ORG,
        channel_session_id: CHANNEL,
        waba_id: "conta-1",
      },
      {
        ...row({ id: "77777777-7777-4777-8777-777777777777", name: "em_revisao", status: "PENDING" }),
        organization_id: ORG,
        channel_session_id: CHANNEL,
        waba_id: "conta-1",
      },
    ],
    channel_sessions: [
      { id: CHANNEL, organization_id: ORG, provider: "outro", meta_waba_id: null },
      { id: OTHER_CHANNEL, organization_id: ORG, provider: "outro", meta_waba_id: null },
    ],
  };
  const db = dbFake(tables);
  const loads = (templateId: string) =>
    carregarModeloDoAviso(db, { organizationId: ORG, channelSessionId: CHANNEL, modeloId: templateId });

  it("approved connection model fits", async () => {
    const r = await loads(TEMPLATE_OF_CONNECTION.id);
    expect(r.ok && r.modelo.name).toBe("aviso_da_equipe");
  });

  it("that of ANOTHER number from the same organization is refused", async () => {
    expect(await loads("55555555-5555-4555-8555-555555555555")).toEqual({ ok: false, motivo: "outra_conexao" });
  });

  it("that of ANOTHER organization is not even found — the organization filter comes before the id", async () => {
    expect(await loads("66666666-6666-4666-8666-666666666666")).toEqual({ ok: false, motivo: "inexistente" });
  });

  it("what is still under review is rejected", async () => {
    expect(await loads("77777777-7777-4777-8777-777777777777")).toEqual({ ok: false, motivo: "nao_aprovado" });
  });

  it("the screen only offers what is useful, and only from this connection", async () => {
    const offered = await modelosDoAvisoDaConexao(db, ORG, CHANNEL);
    expect(offered.map((m) => m.nome)).toEqual(["aviso_da_equipe"]);
    expect(offered[0]).toEqual({ id: TEMPLATE_OF_CONNECTION.id, nome: "aviso_da_equipe", idioma: "pt_BR", corpo: BODY_ONE });
  });
});
