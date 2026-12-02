import { describe, expect, it } from "vitest";

import { desfechoParaARajada, rodarEmRajada, type DesfechoDeUm } from "./rajada";

const CONFIG = { concorrencia: 4, intervaloEntreIniciosMs: 167, tamanhoDoLote: 24, prazoMs: 38_000 };

function scenario(opts: {
  pendentes: number;
  desfecho?: (id: number) => DesfechoDeUm;
  emAndamentoAte?: number;
  duracaoDoEnvioMs?: number;
}) {
  let clock = 0;
  const queue = Array.from({ length: opts.pendentes }, (_, i) => i);
  const sent: number[] = [];
  const starts: number[] = [];
  let questionsOfProgress = 0;
  let completed = 0;
  return {
    enviados: sent,
    inicios: starts,
    get concluiu() {
      return completed;
    },
    dep: {
      buscarLote: async (n: number) => queue.splice(0, n),
      enviarUm: async (id: number) => {
        starts.push(clock);
        clock += opts.duracaoDoEnvioMs ?? 300;
        sent.push(id);
        return opts.desfecho?.(id) ?? { enviadas: 1, pulados: 0, concluidas: 0, detalhe: "enviado:sent:principal" };
      },
      aindaEmAndamento: async () => ++questionsOfProgress <= (opts.emAndamentoAte ?? Infinity),
      concluirSeAcabou: async () => {
        completed++;
        return { enviadas: 0, pulados: 0, concluidas: 1, detalhe: "concluida" };
      },
      agora: () => clock,
      esperar: async (ms: number) => {
        clock += ms;
      },
    },
  };
}

describe("rodarEmRajada", () => {
  it("sends the entire list in one round when within the deadline, then completes", async () => {
    const c = scenario({ pendentes: 60 });
    const r = await rodarEmRajada(c.dep, CONFIG);
    expect(r.enviadas).toBe(60);
    expect(r.concluidas).toBe(1);
    expect(c.concluiu).toBe(1);
    expect(new Set(c.enviados).size).toBe(60);
  });

  it("never starts more than 6 sends per second", async () => {
    const c = scenario({ pendentes: 100, duracaoDoEnvioMs: 0 });
    await rodarEmRajada(c.dep, CONFIG);
    for (let i = 1; i < c.inicios.length; i++) {
      expect(c.inicios[i]! - c.inicios[i - 1]!).toBeGreaterThanOrEqual(167);
    }
  });

  it("stops starting sends at the deadline; the rest wait for the next round", async () => {


    const c = scenario({ pendentes: 1000, duracaoDoEnvioMs: 0 });
    const r = await rodarEmRajada(c.dep, CONFIG);

    expect(r.enviadas).toBeGreaterThanOrEqual(220);
    expect(r.enviadas).toBeLessThanOrEqual(228);
    expect(c.concluiu).toBe(0);
    expect(r.detalhe).toMatch(/:prazo$/);
  });

  it("platform failure pauses the campaign: no new sends afterward", async () => {
    const c = scenario({
      pendentes: 50,
      desfecho: (id) =>
        id === 5
          ? { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "pausada:132015" }
          : { enviadas: 1, pulados: 0, concluidas: 0, detalhe: "enviado:sent:principal" },
    });
    const r = await rodarEmRajada(c.dep, CONFIG);

    expect(c.enviados.length).toBeLessThanOrEqual(9);
    expect(r.detalhe).toMatch(/pausada:132015$/);
  });

  it("provider requests slowdown: burst stops and the rest wait for the next round", async () => {
    const c = scenario({
      pendentes: 50,
      desfecho: (id) =>
        id === 10
          ? { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "limite:429" }
          : { enviadas: 1, pulados: 0, concluidas: 0, detalhe: "enviado:sent:principal" },
    });
    const r = await rodarEmRajada(c.dep, CONFIG);
    expect(c.enviados.length).toBeLessThan(15);
    expect(r.detalhe).toMatch(/limite:429$/);
  });

  it("pausing through the screen between batches stops the burst", async () => {
    const c = scenario({ pendentes: 100, emAndamentoAte: 1 });
    const r = await rodarEmRajada(c.dep, CONFIG);
    expect(r.enviadas).toBe(24);
    expect(r.detalhe).toMatch(/fora_de_andamento$/);
  });

  it("returns every used number once (#3112)", async () => {
    const c = scenario({
      pendentes: 9,
      desfecho: (id) => ({
        enviadas: 1,
        pulados: 0,
        concluidas: 0,
        detalhe: "enviado:sent:rodizio",
        numero: id % 3 === 0 ? "vinculado" : "principal",
      }),
    });
    const r = await rodarEmRajada(c.dep, CONFIG);
    expect(r.enviadas).toBe(9);
    expect([...r.numeros].sort()).toEqual(["principal", "vinculado"]);
  });

  it("skipped blocked/excluded recipients do not stop the burst", async () => {
    const c = scenario({
      pendentes: 30,
      desfecho: (id) =>
        id % 3 === 0
          ? { enviadas: 0, pulados: 1, concluidas: 0, detalhe: "pulado:opt_out" }
          : { enviadas: 1, pulados: 0, concluidas: 0, detalhe: "enviado:sent:principal" },
    });
    const r = await rodarEmRajada(c.dep, CONFIG);
    expect(r.enviadas + r.pulados).toBe(30);
    expect(r.pulados).toBe(10);
  });
});

describe("desfechoParaARajada", () => {
  it("only outcomes affecting subsequent sends stop the burst", () => {
    for (const d of ["pausada:131048", "ritmo:fora_da_janela", "canal:sem_numero_livre", "limite:130429", "erro_na_reserva:x", "org_nao_operante"]) {
      expect(desfechoParaARajada(d)).toBe(true);
    }
    for (const d of ["enviado:sent:principal", "pulado:opt_out", "pulado:suprimido", "falhou", "ja_reservado", "falha:modelo_sem_valores"]) {
      expect(desfechoParaARajada(d)).toBe(false);
    }
  });
});
