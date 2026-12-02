import { describe, expect, it } from "vitest";

import {
  agendaRetorno,
  cancelaRetorno,
  listaRetornos,
  situacaoDoRetorno,
  statusDaPromessaNaFila,
  validaInstanteDoRetorno,
  type PayloadDoRetorno,
  type RetornoAgendado,
  type RetornoDb,
} from "./retorno";
import { resolveJanelaDeRetorno, RETORNO_MIN_AHEAD_MS_PADRAO } from "./janela";

const NOW = new Date("2026-08-04T12:00:00Z");
const WINDOW = { minAheadMs: 30 * 60_000, maxAheadMs: 30 * 86_400_000, staggerWindowMs: 0 };
const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";

function returnFake(over: Partial<RetornoAgendado> = {}): RetornoAgendado {
  return {
    id: "ret-1",
    contactId: CONTACT,
    quando: "2026-08-06T13:00:00.000Z",
    prometidoPara: "2026-08-06T13:00:00Z",
    situacao: "agendado",
    motivo: "reconfirmar a consulta",
    promessa: "confirmo com você na quarta",
    canceladoEm: null,
    motivoDoCancelamento: null,
    ...over,
  };
}

interface Spy {
  db: RetornoDb;
  inseridos: Array<{ contactId: string; quando: Date; payload: PayloadDoRetorno }>;
  cancelados: string[];
}

function fakeDb(over: Partial<RetornoDb> = {}): Spy {
  const inserted: Spy["inseridos"] = [];
  const canceled: string[] = [];
  const db: RetornoDb = {
    buscaRetornoVivo: async () => null,
    insere: async (_orgId, input) => {
      inserted.push({ contactId: input.contactId, quando: input.quando, payload: input.payload });
      return returnFake({ quando: input.quando.toISOString() });
    },
    buscaPorId: async () => returnFake(),
    marcaCancelado: async (_orgId, id) => {
      canceled.push(id);
      return true;
    },
    lista: async () => [returnFake()],
    ...over,
  };
  return { db, inseridos: inserted, cancelados: canceled };
}

describe("validaInstanteDoRetorno", () => {
  it("rejects non-ISO-8601 dates", () => {
    const r = validaInstanteDoRetorno("amanhã de manhã", NOW, WINDOW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.codigo).toBe("instante_invalido");
  });

  it("rejects past instants", () => {
    const r = validaInstanteDoRetorno("2026-08-04T11:59:00Z", NOW, WINDOW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.codigo).toBe("instante_no_passado");
  });

  it("rejects times within minimum notice", () => {


    const r = validaInstanteDoRetorno("2026-08-04T12:29:00Z", NOW, WINDOW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.codigo).toBe("instante_fora_da_janela");
  });

  it("accepts EXACT minimum notice", () => {
    const r = validaInstanteDoRetorno("2026-08-04T12:30:00Z", NOW, WINDOW);
    expect(r.ok).toBe(true);
  });

  it("accepts EXACT maximum horizon; rejects one minute beyond", () => {
    const inLimit = new Date(NOW.getTime() + WINDOW.maxAheadMs).toISOString();
    expect(validaInstanteDoRetorno(inLimit, NOW, WINDOW).ok).toBe(true);

    const beyond = new Date(NOW.getTime() + WINDOW.maxAheadMs + 60_000).toISOString();
    const r = validaInstanteDoRetorno(beyond, NOW, WINDOW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.codigo).toBe("instante_fora_da_janela");
  });
});

describe("agendaRetorno", () => {
  it("creates returns with reason, promise and ABSOLUTE payload instant", async () => {
    const spy = fakeDb();
    const r = await agendaRetorno(
      spy.db,
      { agora: NOW, janela: WINDOW },
      { orgId: ORG, contactId: CONTACT },
      {
        motivo: "reconfirmar a consulta",
        prometidoPara: "2026-08-06T13:00:00Z",
        promessa: "confirmo com você na quarta",
      },
    );

    expect(r.ok).toBe(true);
    expect(spy.inseridos).toHaveLength(1);
    const payload = spy.inseridos[0]!.payload;


    expect(payload.promised_at).toBe("2026-08-06T13:00:00Z");
    expect(payload.reason).toBe("reconfirmar a consulta");
    expect(payload.promise).toBe("confirmo com você na quarta");
  });

  it("never creates a second live return", async () => {
    const existing = returnFake({ id: "ret-existente" });
    const spyLocal = fakeDb({ buscaRetornoVivo: async () => existing });

    const r = await agendaRetorno(
      spyLocal.db,
      { agora: NOW, janela: WINDOW },
      { orgId: ORG, contactId: CONTACT },
      { motivo: "reconfirmar", prometidoPara: "2026-08-06T13:00:00Z", promessa: "volto quarta" },
    );

    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("esperava recusa");
    expect(r.codigo).toBe("ja_existe_retorno");
    expect(r.existente?.id).toBe("ret-existente");


    expect(spyLocal.inseridos).toHaveLength(0);
  });

  it("invalid instants avoid database queries", async () => {


    let queries = 0;
    const spyLocal2 = fakeDb({
      buscaRetornoVivo: async () => {
        queries += 1;
        return null;
      },
    });
    await agendaRetorno(
      spyLocal2.db,
      { agora: NOW, janela: WINDOW },
      { orgId: ORG, contactId: CONTACT },
      { motivo: "x", prometidoPara: "amanhã", promessa: "y" },
    );
    expect(queries).toBe(0);
  });

  it("staggers same-minute contacts instead of simultaneous dispatch", async () => {
    const windowWithStagger = { ...WINDOW, staggerWindowMs: 60_000 };
    const times: number[] = [];
    for (const contact of [CONTACT, "33333333-3333-4333-8333-333333333333"]) {
      const spyLocal3 = fakeDb();
      await agendaRetorno(
        spyLocal3.db,
        { agora: NOW, janela: windowWithStagger },
        { orgId: ORG, contactId: contact },
        { motivo: "x", prometidoPara: "2026-08-06T13:00:00Z", promessa: "y" },
      );
      times.push(spyLocal3.inseridos[0]!.quando.getTime());
    }
    expect(times[0]).not.toBe(times[1]);
  });
});

describe("cancelaRetorno", () => {
  it("cancels scheduled returns", async () => {
    const spyLocal4 = fakeDb();
    const r = await cancelaRetorno(
      spyLocal4.db,
      { agora: NOW },
      { orgId: ORG, retornoId: "ret-1" },
      { motivo: "o cliente respondeu" },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error("esperava sucesso");
    expect(r.retorno.situacao).toBe("cancelado");
    expect(r.retorno.motivoDoCancelamento).toBe("o cliente respondeu");
    expect(spyLocal4.cancelados).toEqual(["ret-1"]);
  });

  it("rejects ALREADY-FIRED return cancellation without writes", async () => {


    const spyLocal5 = fakeDb({ buscaPorId: async () => returnFake({ situacao: "disparado" }) });
    const r = await cancelaRetorno(
      spyLocal5.db,
      { agora: NOW },
      { orgId: ORG, retornoId: "ret-1" },
      { motivo: "tarde demais" },
    );
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("esperava recusa");
    expect(r.codigo).toBe("ja_encerrado");
    expect(spyLocal5.cancelados).toEqual([]);
  });

  it("losing dispatch races yields ja_encerrado, never success", async () => {
    const spyLocal6 = fakeDb({ marcaCancelado: async () => false });
    const r = await cancelaRetorno(
      spyLocal6.db,
      { agora: NOW },
      { orgId: ORG, retornoId: "ret-1" },
      { motivo: "tentando" },
    );
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("esperava recusa");
    expect(r.codigo).toBe("ja_encerrado");
  });

  it("missing returns yield nao_encontrado", async () => {
    const spyLocal7 = fakeDb({ buscaPorId: async () => null });
    const r = await cancelaRetorno(
      spyLocal7.db,
      { agora: NOW },
      { orgId: ORG, retornoId: "ret-1" },
      { motivo: "x" },
    );
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("esperava recusa");
    expect(r.codigo).toBe("nao_encontrado");
  });
});

describe("situacaoDoRetorno", () => {
  it("distinguishes canceled from fired beyond enabled=false", () => {
    expect(situacaoDoRetorno({ enabled: true, cancelled_at: null })).toBe("agendado");
    expect(situacaoDoRetorno({ enabled: false, cancelled_at: null })).toBe("disparado");
    expect(situacaoDoRetorno({ enabled: false, cancelled_at: "2026-08-04T12:00:00Z" })).toBe(
      "cancelado",
    );
  });

  it("enabled=false with org_nao_operante is NOT fired", () => {
    expect(
      situacaoDoRetorno({ enabled: false, cancelled_at: null, last_error: "org_nao_operante" }),
    ).toBe("nao_disparado");
    expect(situacaoDoRetorno({ enabled: false, cancelled_at: null, last_error: null })).toBe("disparado");
    expect(
      situacaoDoRetorno({ enabled: false, cancelled_at: "2026-08-04T12:00:00Z", last_error: "org_nao_operante" }),
    ).toBe("cancelado");
    expect(
      situacaoDoRetorno({ enabled: true, cancelled_at: null, last_error: "org_nao_operante" }),
    ).toBe("agendado");
  });
});

describe("listaRetornos", () => {
  it("caps requests at 100 and floors at 1", async () => {
    const limits: number[] = [];
    const spyLocal8 = fakeDb({
      lista: async (_o, _c, limit) => {
        limits.push(limit);
        return [];
      },
    });
    await listaRetornos(spyLocal8.db, { orgId: ORG, contactId: CONTACT }, { limite: 5000 });
    await listaRetornos(spyLocal8.db, { orgId: ORG, contactId: CONTACT }, { limite: 0 });
    expect(limits).toEqual([100, 1]);
  });
});

describe("resolveJanelaDeRetorno", () => {
  it("absent/garbage variables use defaults", () => {
    expect(resolveJanelaDeRetorno({}).minAheadMs).toBe(RETORNO_MIN_AHEAD_MS_PADRAO);
    expect(resolveJanelaDeRetorno({ FOLLOWUP_MIN_AHEAD_MS: "abc" }).minAheadMs).toBe(
      RETORNO_MIN_AHEAD_MS_PADRAO,
    );
  });

  it("respects configured knobs rather than constants", () => {
    expect(resolveJanelaDeRetorno({ FOLLOWUP_MIN_AHEAD_MS: "600000" }).minAheadMs).toBe(600_000);

    expect(resolveJanelaDeRetorno({ CRON_STAGGER_WINDOW_MS: "0" }).staggerWindowMs).toBe(0);
  });
});

describe("statusDaPromessaNaFila", () => {
  it("organization-disabled returns are NOT completed", () => {
    expect(statusDaPromessaNaFila({ enabled: false, cancelled_at: null, last_error: "org_nao_operante" })).toBe("não disparada");
  });
  it("genuinely fired returns remain completed; canceled/live states unchanged", () => {
    expect(statusDaPromessaNaFila({ enabled: false, cancelled_at: null, last_error: null })).toBe("concluída");
    expect(statusDaPromessaNaFila({ enabled: false, cancelled_at: "2026-01-01", last_error: "org_nao_operante" })).toBe("cancelada");
    expect(statusDaPromessaNaFila({ enabled: true, cancelled_at: null, last_error: "org_nao_operante" })).toBe("agendada");
  });
});
