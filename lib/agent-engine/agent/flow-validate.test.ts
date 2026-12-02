import { describe, expect, it, vi } from "vitest";
import type pg from "pg";

vi.mock("../edge/llm/run-model-call", () => ({ runModelCall: vi.fn() }));

import { runModelCall } from "../edge/llm/run-model-call";
import {
  montarMensagemDoValidador,
  parseLeituraDoValidador,
  validarRespostaDoFluxo,
  type PerguntaDoFluxo,
} from "./flow-validate";

const runModelCallMock = vi.mocked(runModelCall);
const logger = { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} } as never;
const db = {} as pg.Pool;
const cfg = {} as never;

const QUESTION: PerguntaDoFluxo = { key: "troca_ano", label: "Ano", type: "number" };

describe("montarMensagemDoValidador", () => {
  it("includes pending questions, completed fields and latest messages", () => {
    const msg = montarMensagemDoValidador(
      [QUESTION, { key: "troca_km", label: "Km", type: "number" }],
      [{ key: "moto_troca", label: "Moto", valor: "CG 125" }],
      [
        { de: "loja", texto: "De que ano ela é?" },
        { de: "cliente", texto: "é 2019" },
      ],
    );
    expect(msg).toContain("chave: troca_ano, tipo: number");
    expect(msg).toContain("chave: troca_km, tipo: number");
    expect(msg).toContain("chave: moto_troca): CG 125");
    expect(msg).toContain("CLIENTE: é 2019");
  });

  it("no pending questions explicitly declares their absence", () => {
    const msg = montarMensagemDoValidador([], [{ key: "ano", label: "Ano", valor: "2019" }], []);
    expect(msg).toContain("(nenhuma)");
  });

  it("select lists options", () => {
    const msg = montarMensagemDoValidador(
      [{ key: "cor", label: "Color", type: "select", options: ["Blue", "Vermelha"] }],
      [],
      [],
    );
    expect(msg).toContain("uma de: Azul, Vermelha");
  });

  it("lists fields CLOSED due to no answer, for late replies", () => {
    const msg = montarMensagemDoValidador([], [], [], [
      { key: "cpf", label: "CPF", type: "text", question: "Pode me passar seu CPF?" },
    ]);
    expect(msg).toContain("## Fields closed for no answer (ONLY include them if the message provides them)");
    expect(msg).toContain("chave: cpf");
  });
});

describe("parseLeituraDoValidador", () => {
  it("reads the new format (answer list), even inside a fence", () => {
    expect(
      parseLeituraDoValidador(
        '```json\n{"respostas":[{"campo":"troca_ano","valor":"2019"},{"campo":"troca_km","valor":"120"}]}\n```',
      ),
    ).toEqual({
      respostas: [
        { campo: "troca_ano", valor: "2019" },
        { campo: "troca_km", valor: "120" },
      ],
    });
  });

  it("accepts the old field/answered/value format for compatibility", () => {
    expect(
      parseLeituraDoValidador('{"campo":"troca_ano","respondeu":true,"valor":"2019"}'),
    ).toEqual({ respostas: [{ campo: "troca_ano", valor: "2019" }] });
    expect(parseLeituraDoValidador('{"campo":"","respondeu":false,"valor":""}')).toEqual({
      respostas: [],
    });
  });

  it("output without JSON becomes null", () => {
    expect(parseLeituraDoValidador("não sei")).toBeNull();
  });
});

describe("validarRespostaDoFluxo", () => {
  const base = {
    perguntas: [QUESTION] as readonly PerguntaDoFluxo[],
    preenchidos: [] as readonly { key: string; label: string; valor: string }[],
    mensagens: [] as readonly { de: "cliente" | "loja"; texto: string }[],
  };

  it("valid value answering a pending field → respondeu", async () => {
    runModelCallMock.mockResolvedValue({
      result: { text: '{"respostas":[{"campo":"troca_ano","valor":"2019"}]}' },
    } as never);
    const r = await validarRespostaDoFluxo(
      db,
      cfg,
      { tenantId: "o", leadId: "l", jobId: "j" },
      { ...base, textoAtual: "é 2019" },
      { log: logger },
    );
    expect(r).toEqual({ resultado: "respondeu", respostas: [{ campo: "troca_ano", valor: "2019" }] });
  });

  it("MULTIPLE fields at once in any order → returns all valid ones", async () => {
    runModelCallMock.mockResolvedValue({
      result: {
        text: '{"respostas":[{"campo":"troca_km","valor":"120"},{"campo":"troca_ano","valor":"2015"}]}',
      },
    } as never);
    const r = await validarRespostaDoFluxo(
      db,
      cfg,
      { tenantId: "o", leadId: "l", jobId: "j" },
      {
        perguntas: [
          { key: "troca_ano", label: "Ano", type: "number" },
          { key: "troca_km", label: "Km", type: "number" },
        ],
        preenchidos: [],
        mensagens: [{ de: "cliente", texto: "é de 2015 e rodou 120 km" }],
      },
      { log: logger },
    );
    expect(r).toEqual({
      resultado: "respondeu",
      respostas: [
        { campo: "troca_km", valor: "120" },
        { campo: "troca_ano", valor: "2015" },
      ],
    });
  });

  it("values incompatible with the type are DISCARDED, never stored as garbage", async () => {
    runModelCallMock.mockResolvedValue({
      result: { text: '{"respostas":[{"campo":"troca_ano","valor":"ok"}]}' },
    } as never);
    const r = await validarRespostaDoFluxo(
      db,
      cfg,
      { tenantId: "o", leadId: "l", jobId: "j" },
      base,
      { log: logger },
    );
    expect(r).toEqual({ resultado: "nao_respondeu" });
  });

  it("CORRECTION: accepts corrections to correctable completed fields", async () => {
    runModelCallMock.mockResolvedValue({
      result: { text: '{"respostas":[{"campo":"moto_troca","valor":"CG 150"}]}' },
    } as never);
    const r = await validarRespostaDoFluxo(
      db,
      cfg,
      { tenantId: "o", leadId: "l", jobId: "j" },
      {
        ...base,
        preenchidos: [{ key: "moto_troca", label: "Moto", valor: "CG 125" }],
        textoAtual: "na verdade é uma CG 150",
      },
      { log: logger },
    );
    expect(r).toEqual({ resultado: "respondeu", respostas: [{ campo: "moto_troca", valor: "CG 150" }] });
  });

  it("ignores unknown fields that are neither pending nor correctable", async () => {
    runModelCallMock.mockResolvedValue({
      result: { text: '{"respostas":[{"campo":"outro_campo","valor":"x"}]}' },
    } as never);
    const r = await validarRespostaDoFluxo(
      db,
      cfg,
      { tenantId: "o", leadId: "l", jobId: "j" },
      base,
      { log: logger },
    );
    expect(r).toEqual({ resultado: "nao_respondeu" });
  });

  it("empty list → nao_respondeu", async () => {
    runModelCallMock.mockResolvedValue({ result: { text: '{"respostas":[]}' } } as never);
    const r = await validarRespostaDoFluxo(
      db,
      cfg,
      { tenantId: "o", leadId: "l", jobId: "j" },
      base,
      { log: logger },
    );
    expect(r).toEqual({ resultado: "nao_respondeu" });
  });

  it("model failure → indefinido; the turn continues", async () => {
    runModelCallMock.mockRejectedValue(new Error("no key"));
    const r = await validarRespostaDoFluxo(
      db,
      cfg,
      { tenantId: "o", leadId: "l", jobId: "j" },
      base,
      { log: logger },
    );
    expect(r).toEqual({ resultado: "indefinido" });
  });

  it("no pending or correctable fields means no model call", async () => {
    runModelCallMock.mockReset();
    const r = await validarRespostaDoFluxo(
      db,
      cfg,
      { tenantId: "o", leadId: "l", jobId: "j" },
      { perguntas: [], preenchidos: [], mensagens: [] },
      { log: logger },
    );
    expect(r).toEqual({ resultado: "nao_respondeu" });
    expect(runModelCallMock).not.toHaveBeenCalled();
  });

  it("LATE REPLY: accepts a field closed for no answer when the message supplies it", async () => {
    runModelCallMock.mockReset();
    runModelCallMock.mockResolvedValue({
      result: { text: '{"respostas":[{"campo":"cpf","valor":"12345678900"}]}' },
    } as never);
    const r = await validarRespostaDoFluxo(
      db,
      cfg,
      { tenantId: "o", leadId: "l", jobId: "j" },
      {
        perguntas: [],
        preenchidos: [],
        esgotados: [{ key: "cpf", label: "CPF", type: "text" }],
        mensagens: [{ de: "cliente", texto: "meu cpf é 12345678900" }],
      },
      { log: logger },
    );
    expect(r).toEqual({ resultado: "respondeu", respostas: [{ campo: "cpf", valor: "12345678900" }] });
  });

  it("uses the turn's auxiliary model; installations without default_model still get a validator", async () => {
    runModelCallMock.mockReset();
    runModelCallMock.mockResolvedValue({ result: { text: '{"respostas":[]}' } } as never);
    await validarRespostaDoFluxo(
      db,
      cfg,
      { tenantId: "o", leadId: "l", jobId: "j" },
      base,
      { log: logger, aux: { model: "gpt-5.4-mini", llmOverride: { provider: "openai", credentialId: null } } },
    );
    expect(runModelCallMock.mock.calls[0]![2]).toMatchObject({
      purpose: "flow_validate",
      model: "gpt-5.4-mini",
      llmOverride: { provider: "openai", credentialId: null },
    });
  });

  describe("message grounding (finding 4 of the #1130 proof)", () => {
    const replyOfModel = (json: unknown) =>
      runModelCallMock.mockResolvedValue({ result: { text: JSON.stringify(json) } } as never);

    it('"moto de uns 15 mil" does not become the "Outra" option', async () => {
      replyOfModel({ respostas: [{ campo: "modelo_interesse", valor: "Other" }] });
      const r = await validarRespostaDoFluxo(db, cfg, { tenantId: "o", leadId: "l", jobId: "j" }, {
        perguntas: [
          { key: "cpf", label: "CPF", type: "cpf" },
          { key: "modelo_interesse", label: "Modelo de interesse", type: "select", options: ["CG 160", "Fazer 250", "XRE 300", "Other"] },
        ],
        preenchidos: [],
        mensagens: [],
        textoAtual: "oi, voltei. então, como fica a parcela de uma moto de uns 15 mil?",
      }, { log: logger });
      expect(r).toEqual({ resultado: "nao_respondeu" });
    });

    it('"Honda CG 125" identifies the motorcycle, not YEAR 125', async () => {
      replyOfModel({ respostas: [{ campo: "moto_troca", valor: "Honda CG 125" }, { campo: "ano_troca", valor: "125" }] });
      const r = await validarRespostaDoFluxo(db, cfg, { tenantId: "o", leadId: "l", jobId: "j" }, {
        perguntas: [
          { key: "moto_troca", label: "Moto na troca", type: "text" },
          { key: "ano_troca", label: "Ano da moto", type: "number" },
        ],
        preenchidos: [],
        mensagens: [],
        textoAtual: "tenho uma Honda CG 125 pra troca",
      }, { log: logger });
      expect(r).toEqual({ resultado: "respondeu", respostas: [{ campo: "moto_troca", valor: "Honda CG 125" }] });
    });

    it("rejects invalid CPF check digits; accepts valid ones and checks corrections", async () => {
      const questions = [{ key: "cpf", label: "CPF", type: "cpf" as const }];
      replyOfModel({ respostas: [{ campo: "cpf", valor: "12345678900" }] });
      expect(
        await validarRespostaDoFluxo(db, cfg, { tenantId: "o", leadId: "l", jobId: "j" },
          { perguntas: questions, preenchidos: [], mensagens: [], textoAtual: "meu cpf é 123.456.789-00" }, { log: logger }),
      ).toEqual({ resultado: "nao_respondeu" });

      replyOfModel({ respostas: [{ campo: "cpf", valor: "52998224725" }] });
      expect(
        await validarRespostaDoFluxo(db, cfg, { tenantId: "o", leadId: "l", jobId: "j" },
          { perguntas: questions, preenchidos: [], mensagens: [], textoAtual: "529.982.247-25" }, { log: logger }),
      ).toEqual({ resultado: "respondeu", respostas: [{ campo: "cpf", valor: "52998224725" }] });

      replyOfModel({ respostas: [{ campo: "cpf", valor: "11144477735" }] });
      expect(
        await validarRespostaDoFluxo(db, cfg, { tenantId: "o", leadId: "l", jobId: "j" },
          {
            perguntas: [],
            preenchidos: [{ key: "cpf", label: "CPF", valor: "52998224725", type: "cpf" }],
            mensagens: [],
            textoAtual: "opa, digitei errado, o certo é 111.444.777-35",
          }, { log: logger }),
      ).toEqual({ resultado: "respondeu", respostas: [{ campo: "cpf", valor: "11144477735" }] });
    });

    it("no customer message means no grounding", async () => {
      replyOfModel({ respostas: [{ campo: "troca_ano", valor: "2019" }] });
      expect(
        await validarRespostaDoFluxo(db, cfg, { tenantId: "o", leadId: "l", jobId: "j" }, base, { log: logger }),
      ).toEqual({ resultado: "nao_respondeu" });
    });
  });

  describe("adversarial PR review 2", () => {
    const ids = { tenantId: "o", leadId: "l", jobId: "j" };
    const modelLocal = (json: unknown) =>
      runModelCallMock.mockResolvedValue({ result: { text: JSON.stringify(json) } } as never);

    it('no prior question: "sim, quero financiar" is not tem_cnh and "quero financiar" is not a name', async () => {
      modelLocal({ respostas: [{ campo: "tem_cnh", valor: "true" }, { campo: "nome_completo", valor: "Lia Mendes" }] });
      const questionsLocal = [
        { key: "tem_cnh", label: "Tem CNH", type: "boolean" as const },
        { key: "nome_completo", label: "Full name", type: "text" as const },
      ];
      expect(
        await validarRespostaDoFluxo(db, cfg, ids, { perguntas: questionsLocal, preenchidos: [], mensagens: [], textoAtual: "sim, quero financiar", perguntaAtual: null }, { log: logger }),
      ).toEqual({ resultado: "nao_respondeu" });
      expect(
        await validarRespostaDoFluxo(db, cfg, ids, { perguntas: questionsLocal, preenchidos: [], mensagens: [], textoAtual: "quero financiar", perguntaAtual: null }, { log: logger }),
      ).toEqual({ resultado: "nao_respondeu" });
    });

    it("with the question ASKED, a bare yes answers it", async () => {
      modelLocal({ respostas: [{ campo: "tem_cnh", valor: "true" }] });
      expect(
        await validarRespostaDoFluxo(db, cfg, ids, {
          perguntas: [{ key: "tem_cnh", label: "Tem CNH", type: "boolean" }],
          preenchidos: [], mensagens: [], textoAtual: "sim", perguntaAtual: "tem_cnh",
        }, { log: logger }),
      ).toEqual({ resultado: "respondeu", respostas: [{ campo: "tem_cnh", valor: "true" }] });
    });

    it('date: "nasci em 12/03/1990" does not support 1985-07-20; accepts the written date', async () => {
      const questionsLocal2 = [{ key: "nascimento", label: "Date of birth", type: "date" as const }];
      modelLocal({ respostas: [{ campo: "nascimento", valor: "1985-07-20" }] });
      expect(
        await validarRespostaDoFluxo(db, cfg, ids, { perguntas: questionsLocal2, preenchidos: [], mensagens: [], textoAtual: "nasci em 12/03/1990", perguntaAtual: "nascimento" }, { log: logger }),
      ).toEqual({ resultado: "nao_respondeu" });
      expect(
        await validarRespostaDoFluxo(db, cfg, ids, { perguntas: questionsLocal2, preenchidos: [], mensagens: [], textoAtual: "a revisão foi 10/05/2023", perguntaAtual: null }, { log: logger }),
      ).toEqual({ resultado: "nao_respondeu" });
      modelLocal({ respostas: [{ campo: "nascimento", valor: "1990-03-12" }] });
      expect(
        await validarRespostaDoFluxo(db, cfg, ids, { perguntas: questionsLocal2, preenchidos: [], mensagens: [], textoAtual: "nasci em 12 de março de 1990", perguntaAtual: "nascimento" }, { log: logger }),
      ).toEqual({ resultado: "respondeu", respostas: [{ campo: "nascimento", valor: "1990-03-12" }] });
    });

    it("burst: CPF in the batch's second message is grounded", async () => {
      modelLocal({ respostas: [{ campo: "cpf", valor: "529.982.247-25" }] });
      expect(
        await validarRespostaDoFluxo(db, cfg, ids, {
          perguntas: [{ key: "cpf", label: "CPF", type: "cpf" }],
          preenchidos: [], mensagens: [], textoAtual: "oi\nmeu cpf é 529.982.247-25", perguntaAtual: "cpf",
        }, { log: logger }),
      ).toEqual({ resultado: "respondeu", respostas: [{ campo: "cpf", valor: "52998224725" }] });
    });
  });
});

