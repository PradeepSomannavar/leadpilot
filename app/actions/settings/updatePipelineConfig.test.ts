import { beforeEach, describe, expect, it, vi } from "vitest";

const FUNIL = "ffffffff-0000-4000-8000-00000000000f";
const OUTRO_FUNIL = "eeeeeeee-0000-4000-8000-00000000000e";
const ORG = "22222222-2222-4222-8222-222222222222";

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  regras: [] as Array<{ name: string; trigger_config: unknown }>,
  filtrosDasRegras: [] as Array<[string, unknown]>,
  gravou: null as unknown,
  idioma: "pt-BR",
  /** A organização da LINHA e o papel de quem salva — o caso de recusa os varia. */
  orgDaFila: "22222222-2222-4222-8222-222222222222",
  papel: "admin" as "admin" | "manager" | "agent" | "viewer",
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: () => null }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({
    id: "11111111-1111-4111-8111-111111111111",
    is_platform_admin: false,
    platform_admin_scope: null,
    support: null,
    idioma: h.idioma,
  }),
  resolveActiveOrg: async () => ({ orgId: ORG, role: h.papel }),
  mfaEmDivida: async () => false,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (tabela: string) => {
      const cadeia: Record<string, unknown> = {};
      if (tabela === "crm_pipelines") {
        cadeia.select = () => cadeia;
        cadeia.eq = () => cadeia;
        cadeia.maybeSingle = async () => ({
          data: { vocabulary: {}, settings: h.settings, organization_id: h.orgDaFila },
          error: null,
        });
        cadeia.update = (payload: unknown) => {
          h.gravou = payload;
          return { eq: async () => ({ error: null }) };
        };
        return cadeia;
      }
      expect(tabela).toBe("automation_rules");
      // O dublê aplica os filtros de verdade: a regra de outra org, desligada ou
      // de outro gatilho só some se a rota pedir que suma.
      cadeia.select = () => cadeia;
      cadeia.eq = (coluna: string, valor: unknown) => {
        h.filtrosDasRegras.push([coluna, valor]);
        return cadeia;
      };
      cadeia.then = (resolve: (r: unknown) => unknown) => {
        const linhas = h.regras.filter((r) =>
          h.filtrosDasRegras.every(
            ([coluna, valor]) => (r as Record<string, unknown>)[coluna] === valor,
          ),
        );
        return Promise.resolve({ data: linhas, error: null }).then(resolve);
      };
      return cadeia;
    },
  }),
}));

import { updatePipelineConfig } from "./updatePipelineConfig";

function regra(name: string, campo: string, extra: Record<string, unknown> = {}) {
  return {
    name,
    organization_id: ORG,
    is_active: true,
    trigger_event: "lead.date_field_due",
    trigger_config: { pipeline_id: FUNIL, campo, dias: 3 },
    ...extra,
  };
}

const NASCIMENTO_NEGOCIO = { key: "nascimento", label: "Nascimento", type: "date" as const };
const NASCIMENTO_CONTATO = { ...NASCIMENTO_NEGOCIO, escopo: "contato" as const };

beforeEach(() => {
  h.settings = { fields: [NASCIMENTO_NEGOCIO] };
  h.regras = [];
  h.filtrosDasRegras = [];
  h.gravou = null;
  h.idioma = "pt-BR";
  h.orgDaFila = ORG;
  h.papel = "admin";
});

describe("updatePipelineConfig — campo que vira Contato e o gatilho por data", () => {
  it("recusa quando uma regra ATIVA do gatilho por data lê o campo, e nomeia a regra", async () => {
    h.regras = [regra("Parabéns", "nascimento")];

    const r = await updatePipelineConfig(FUNIL, { fields: [NASCIMENTO_CONTATO] });

    expect(r).toEqual({
      ok: false,
      error:
        'The rule "Parabéns" uses, in the date trigger, a field you marked as Contact, and the trigger only reads deal fields: it would stop firing. Change the rule\'s field or turn it off first.',
    });
    expect(h.gravou).toBeNull();
    expect(h.filtrosDasRegras).toContainEqual(["organization_id", ORG]);
  });

  it("o nome da regra sai como foi escrito, mesmo com $& ou $1", async () => {
    h.regras = [regra("Cupom R$& 10 $1", "nascimento")];

    const r = await updatePipelineConfig(FUNIL, { fields: [NASCIMENTO_CONTATO] });

    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain('"Cupom R$& 10 $1"');
  });

  it("cita até três regras e conta o resto, no idioma de quem salva", async () => {
    h.idioma = "es";
    h.regras = ["A", "B", "C", "D", "AND"].map((n) => regra(n, "nascimento"));

    const r = await updatePipelineConfig(FUNIL, { fields: [NASCIMENTO_CONTATO] });

    expect(r).toEqual({
      ok: false,
      error:
        'Las reglas "A", "B", "C" y 2 más usan en el disparador por fecha un campo que marcaste como Contacto, y el disparador solo lee campos del negocio: dejarían de dispararse. Cambia el campo de las reglas o desactívalas antes.',
    });
    expect(h.gravou).toBeNull();
  });

  it("aceita quando a regra está desligada, é de outra org ou de outro funil", async () => {
    h.regras = [
      regra("Off", "nascimento", { is_active: false }),
      regra("Outra org", "nascimento", { organization_id: "99999999-9999-4999-8999-999999999999" }),
      regra("Outro funil", "nascimento", {
        trigger_config: { pipeline_id: OUTRO_FUNIL, campo: "nascimento", dias: 3 },
      }),
    ];

    expect(await updatePipelineConfig(FUNIL, { fields: [NASCIMENTO_CONTATO] })).toEqual({
      ok: true,
    });
    expect(h.gravou).not.toBeNull();
  });

  it("aceita marcar como Contato um campo que nenhuma regra lê", async () => {
    h.regras = [regra("Entrega", "entrega")];

    expect(await updatePipelineConfig(FUNIL, { fields: [NASCIMENTO_CONTATO] })).toEqual({
      ok: true,
    });
    expect(h.gravou).not.toBeNull();
  });

  it("aceita salvar com o campo que segue do Negócio, mesmo com regra ativa na chave", async () => {
    // O caso mais comum: a regra de aniversário funciona e alguém só muda o
    // vocabulário. Recusar aqui travaria a tela de Funis de toda org com regra.
    h.regras = [regra("Parabéns", "nascimento")];

    expect(await updatePipelineConfig(FUNIL, { fields: [NASCIMENTO_NEGOCIO] })).toEqual({
      ok: true,
    });
    expect(h.gravou).not.toBeNull();
  });

  it("aceita trocar de Contato para Negócio, mesmo com regra ativa na chave", async () => {
    h.settings = { fields: [NASCIMENTO_CONTATO] };
    h.regras = [regra("Parabéns", "nascimento")];

    expect(await updatePipelineConfig(FUNIL, { fields: [NASCIMENTO_NEGOCIO] })).toEqual({
      ok: true,
    });
    expect(h.gravou).not.toBeNull();
  });

  it("campo que JÁ era do Contato não é recusado de novo ao salvar outra coisa", async () => {
    h.settings = { fields: [NASCIMENTO_CONTATO] };
    h.regras = [regra("Antiga", "nascimento")];

    expect(await updatePipelineConfig(FUNIL, { fields: [NASCIMENTO_CONTATO] })).toEqual({
      ok: true,
    });
  });
});

describe("updatePipelineConfig — entrada do Inbox por funil (#3011)", () => {
  const STAGE = "aaaaaaaa-1111-4111-8111-111111111111";

  it("grava a etapa declarada no settings do funil, preservando as outras chaves", async () => {
    h.settings = { lost_reasons: ["Price"], entrada_do_inbox: { ativa: false } };

    const r = await updatePipelineConfig(FUNIL, {
      entrada_do_inbox: { ativa: true, stage_id: STAGE },
    });

    expect(r).toEqual({ ok: true });
    const gravado = h.gravou as { settings: Record<string, unknown> };
    expect(gravado.settings.entrada_do_inbox).toEqual({ ativa: true, stage_id: STAGE });
    // O que já estava lá continua lá: o gravador mescla, não substitui o jsonb.
    expect(gravado.settings.lost_reasons).toEqual(["Price"]);
  });

  it("desligar a chave mantém a etapa escolhida — religar não obriga a escolher de novo", async () => {
    h.settings = { entrada_do_inbox: { ativa: true, stage_id: STAGE } };

    const r = await updatePipelineConfig(FUNIL, {
      entrada_do_inbox: { ativa: false, stage_id: STAGE },
    });

    expect(r).toEqual({ ok: true });
    const gravado = h.gravou as { settings: Record<string, unknown> };
    expect(gravado.settings.entrada_do_inbox).toEqual({ ativa: false, stage_id: STAGE });
  });

  it("salvar outra coisa NÃO encosta na entrada do Inbox já configurada", async () => {
    h.settings = { entrada_do_inbox: { ativa: true, stage_id: STAGE } };

    const r = await updatePipelineConfig(FUNIL, { reabertura: "novo_negocio" });

    expect(r).toEqual({ ok: true });
    const gravado = h.gravou as { settings: Record<string, unknown> };
    expect(gravado.settings.entrada_do_inbox).toEqual({ ativa: true, stage_id: STAGE });
    expect(gravado.settings.reabertura).toBe("novo_negocio");
  });

  it("recusa etapa sem forma de identificador antes de gravar", async () => {
    const r = await updatePipelineConfig(FUNIL, {
      entrada_do_inbox: { ativa: true, stage_id: "primeira" },
    });

    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toBe("validation_failed");
    expect(h.gravou, "nada foi gravado").toBeNull();
  });

  it("recusa chave ligada sem booleano — a leitura só aceita o `true` explícito", async () => {
    const patch = {
      entrada_do_inbox: { ativa: "sim", stage_id: STAGE },
    } as unknown as Parameters<typeof updatePipelineConfig>[1];

    const r = await updatePipelineConfig(FUNIL, patch);

    expect(r.ok).toBe(false);
    expect(h.gravou).toBeNull();
  });
});

describe("updatePipelineConfig — o recorte de encerrados antigos do quadro (#2995)", () => {
  it("grava os dias no settings do funil, preservando o que já estava lá", async () => {
    expect(await updatePipelineConfig(FUNIL, { ocultar_encerrados_dias: 15 })).toEqual({
      ok: true,
    });

    expect(h.gravou).toMatchObject({
      settings: { ...h.settings, ocultar_encerrados_dias: 15 },
    });
  });

  it("desligar grava 0 — não pode deixar o número antigo na linha", async () => {
    h.settings = { fields: [NASCIMENTO_NEGOCIO], ocultar_encerrados_dias: 45 };

    expect(await updatePipelineConfig(FUNIL, { ocultar_encerrados_dias: 0 })).toEqual({ ok: true });

    expect(h.gravou).toMatchObject({ settings: { ocultar_encerrados_dias: 0 } });
  });

  it("dias fora da faixa são recusados pelo schema, sem gravar nada", async () => {
    expect(await updatePipelineConfig(FUNIL, { ocultar_encerrados_dias: -1 })).toMatchObject({
      ok: false,
      error: "validation_failed",
    });
    // O teto do domínio: dez anos. Acima disso é linha editada à mão, não tela.
    expect(await updatePipelineConfig(FUNIL, { ocultar_encerrados_dias: 3651 })).toMatchObject({
      ok: false,
      error: "validation_failed",
    });

    expect(h.gravou).toBeNull();
  });
});

describe("updatePipelineConfig — atalhos do card (#3487)", () => {
  const LIGAR = { rotulo: "Turn on", icone: "telefone" as const, url: "tel:{{telefone}}" };

  it.each([
    "javascript:alert(document.cookie)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "vbscript:msgbox(1)",
  ])("recusa %j SEM gravar nada", async (url) => {
    const r = await updatePipelineConfig(FUNIL, {
      atalhos: [{ rotulo: "Armadilha", icone: "link", url }],
    });
    expect(r).toMatchObject({ ok: false, error: "validation_failed" });
    // O que separa "recusou" de "recusou depois de escrever".
    expect(h.gravou).toBeNull();
  });

  it.each(["https://{{lead.site}}/pedido", "https://erp.exemplo.com{{lead.x}}/p"])(
    "recusa marcador no domínio (%j) SEM gravar nada",
    async (url) => {
      const r = await updatePipelineConfig(FUNIL, {
        atalhos: [{ rotulo: "Pedido", icone: "link", url }],
      });
      expect(r).toMatchObject({ ok: false, error: "validation_failed" });
      expect(h.gravou).toBeNull();
    },
  );

  it("grava os três esquemas permitidos no settings do funil", async () => {
    const atalhos = [
      LIGAR,
      {
        rotulo: "Tirar pedido",
        icone: "carrinho" as const,
        url: "https://pedidos.exemplo.com/?cliente={{erp_id}}",
      },
      { rotulo: "Central", icone: "link" as const, url: "http://intranet.exemplo.com/" },
    ];
    expect(await updatePipelineConfig(FUNIL, { atalhos })).toEqual({ ok: true });
    expect(h.gravou).toMatchObject({ settings: { atalhos } });
    // O que já estava no settings continua lá: a action faz merge, não substitui.
    expect((h.gravou as { settings: Record<string, unknown> }).settings.fields).toEqual(
      h.settings.fields,
    );
  });

  it("lista vazia grava `[]` — é assim que o botão sai do card", async () => {
    h.settings = { fields: [NASCIMENTO_NEGOCIO], atalhos: [LIGAR] };
    expect(await updatePipelineConfig(FUNIL, { atalhos: [] })).toEqual({ ok: true });
    expect((h.gravou as { settings: Record<string, unknown> }).settings.atalhos).toEqual([]);
  });

  it("patch sem a chave não mexe no que está gravado", async () => {
    h.settings = { fields: [NASCIMENTO_NEGOCIO], atalhos: [LIGAR] };
    expect(await updatePipelineConfig(FUNIL, { won_reason_required: true })).toEqual({ ok: true });
    expect((h.gravou as { settings: Record<string, unknown> }).settings.atalhos).toEqual([LIGAR]);
  });

  it("recusa mais de seis atalhos e ícone fora do catálogo", async () => {
    const sete = Array.from({ length: 7 }, (_, i) => ({ ...LIGAR, rotulo: `A${i}` }));
    expect(await updatePipelineConfig(FUNIL, { atalhos: sete })).toMatchObject({
      ok: false,
      error: "validation_failed",
    });
    expect(
      await updatePipelineConfig(FUNIL, {
        // `foguete` não está em ICONES_DE_ATALHO: a lista é fixa, do design system.
        atalhos: [{ rotulo: "Open", icone: "foguete" as never, url: "https://x.exemplo.com/" }],
      }),
    ).toMatchObject({ ok: false, error: "validation_failed" });
    expect(h.gravou).toBeNull();
  });
});

describe("updatePipelineConfig — a janela do negócio perdido que volta (#4076)", () => {
  it("grava os dias no settings do funil, preservando o que já estava lá", async () => {
    expect(await updatePipelineConfig(FUNIL, { reabrir_perdido_dias: 30 })).toEqual({ ok: true });

    expect(h.gravou).toMatchObject({
      settings: { ...h.settings, reabrir_perdido_dias: 30 },
    });
  });

  it("desligar grava 0 — não pode deixar a janela antiga na linha", async () => {
    h.settings = { fields: [NASCIMENTO_NEGOCIO], reabrir_perdido_dias: 30 };

    expect(await updatePipelineConfig(FUNIL, { reabrir_perdido_dias: 0 })).toEqual({ ok: true });

    expect(h.gravou).toMatchObject({ settings: { reabrir_perdido_dias: 0 } });
  });

  it("janela fora da faixa é recusada pelo schema, sem gravar nada", async () => {
    expect(await updatePipelineConfig(FUNIL, { reabrir_perdido_dias: -1 })).toMatchObject({
      ok: false,
      error: "validation_failed",
    });
    expect(await updatePipelineConfig(FUNIL, { reabrir_perdido_dias: 3651 })).toMatchObject({
      ok: false,
      error: "validation_failed",
    });

    expect(h.gravou).toBeNull();
  });
});

describe("updatePipelineConfig — a ordem dos campos do funil (#4043)", () => {
  const AEREO = { key: "aereo", label: "Aéreo", type: "text" as const };
  const SEGURO = { key: "seguro", label: "Seguro", type: "text" as const };

  it("grava a lista na ordem recebida, sem normalizar nem truncar", async () => {
    h.settings = { fields: [NASCIMENTO_NEGOCIO], lost_reasons: ["Price"] };

    expect(await updatePipelineConfig(FUNIL, { fields: [SEGURO, AEREO] })).toEqual({ ok: true });

    // As outras chaves do settings seguem intactas: reordenar manda só `fields`.
    expect(h.gravou).toMatchObject({
      settings: { fields: [SEGURO, AEREO], lost_reasons: ["Price"] },
    });
    const gravado = (h.gravou as { settings: { fields: Array<{ key: string }> } }).settings.fields;
    expect(gravado.map((c) => c.key)).toEqual(["seguro", "aereo"]);
  });

  it("recusa chave repetida — a lista deixaria de descrever uma ordem", async () => {
    expect(await updatePipelineConfig(FUNIL, { fields: [AEREO, SEGURO, AEREO] })).toMatchObject({
      ok: false,
      error: "validation_failed",
    });

    expect(h.gravou).toBeNull();
  });

  it("outra organização continua intacta: a recusa vem antes de qualquer escrita", async () => {
    h.orgDaFila = "99999999-9999-4999-8999-999999999999";

    expect(await updatePipelineConfig(FUNIL, { fields: [SEGURO, AEREO] })).toEqual({
      ok: false,
      error: "forbidden_tenant",
    });

    expect(h.gravou).toBeNull();
  });

  it("papel sem permissão de editar o funil recebe recusa NOMEADA", async () => {
    h.papel = "agent";

    expect(await updatePipelineConfig(FUNIL, { fields: [SEGURO, AEREO] })).toEqual({
      ok: false,
      error: "forbidden_role",
    });

    expect(h.gravou).toBeNull();
  });
});
