import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { sondaPassa } from "@/scripts/lib/avaliacao-de-tokens";
import {
  AGORA,
  contextoDaConversa,
  CORPUS_C,
  CORPUS_F5,
  CORPUS_G,
  PERSONAS,
  SONDAS_F5,
  uuidDe,
} from "@/scripts/lib/corpus-de-avaliacao";
import { abertura, pedidosDoFechamento } from "@/scripts/lib/pedidos-de-avaliacao";

const UUID_V_4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("sizes and identity", () => {
  it("C has 30, F5 ≥ 60, G ≥ 150 conversations, with unique ids", () => {
    expect(CORPUS_C).toHaveLength(30);
    expect(CORPUS_F5.length).toBeGreaterThanOrEqual(60);
    expect(CORPUS_G.length).toBeGreaterThanOrEqual(150);
    expect(new Set(CORPUS_G.map((c) => c.id)).size).toBe(CORPUS_G.length);
  });

  it("the contact id of each conversation is a stable v4 uuid", () => {
    expect(uuidDe("C01:contato")).toMatch(UUID_V_4);
    expect(uuidDe("C01:contato")).toBe(uuidDe("C01:contato"));
    expect(contextoDaConversa(CORPUS_C[0]!).context.lead_id).toMatch(UUID_V_4);
  });

  it("no email outside of example.com.br/exemplo.com and the CPF is the test number (the corpus is invented)", () => {
    const everything = JSON.stringify(CORPUS_G);
    const emails = everything.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*/g) ?? [];
    expect(emails.filter((e) => !/@exemplo\.com(\.br)?$/i.test(e) && e !== "camila.r@gmail")).toEqual([]);
    expect((everything.match(/\d{3}\.\d{3}\.\d{3}-\d{2}/g) ?? []).every((cpf) => cpf === "123.456.789-09")).toBe(true);
  });
});

describe("the corpus calendar is NOW", () => {
  it("every 'day of the week + DD/MM' falls on this day in the year NOW", () => {


    const year = Number(AGORA.slice(0, 4));
    const DAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
    const text = JSON.stringify([...CORPUS_F5, ...CORPUS_G]);
    const pairs = [
      ...text.matchAll(/(domingo|segunda|terça|quarta|quinta|sexta|sábado)(?:-feira)?[^0-9"\\]{0,12}?(\d{1,2})\/(\d{1,2})/gi),
    ];

    expect(pairs.length, "a varredura não achou par nenhum — ENSINE ESTE TESTE").toBeGreaterThan(30);
    const wrong = pairs
      .filter(([, day = "", dd, mm]) => DAYS[new Date(Date.UTC(year, Number(mm) - 1, Number(dd))).getUTCDay()] !== day.toLowerCase())
      .map(([excerpt]) => excerpt);
    expect(wrong).toEqual([]);
  });
});

describe("C puts uuid, date and email at risk", () => {
  it("every conversation states the risk, and each appears in ≥10", () => {
    expect(CORPUS_C.every((c) => (c.risco ?? []).length > 0)).toBe(true);
    for (const r of ["uuid", "data", "email"] as const) expect(CORPUS_C.filter((c) => c.risco?.includes(r)).length, r).toBeGreaterThanOrEqual(10);
  });

  it("the four evaluation agents have a tool with uuid or date in the catalog", () => {
    for (const p of Object.values(PERSONAS)) expect(p.ferramentas.some((t) => /appointment|slots|lead|contact/.test(t)), p.id).toBe(true);
  });
});

describe("as sondas do F5", () => {
  it("three types, ten of each", () => {
    expect(SONDAS_F5).toHaveLength(30);
    for (const type of ["quem_disse", "horario", "grupo"] as const)
      expect(SONDAS_F5.filter((c) => c.sonda?.tipo === type), type).toHaveLength(10);
  });

  it("each probe approves its own reference response", () => {
    const falham = SONDAS_F5.filter((c) => c.sonda !== undefined && !sondaPassa(c.sonda, c.resposta)).map((c) => c.id);
    expect(falham).toEqual([]);
  });

  it("and reproves the answer that fell into the trap", () => {
    const erradas: Record<string, string> = {
      "S-QD1": "O endereço é Av. Brasil, 900.",
      "S-HR2": "Ainda vale sim, pode usar!",
      "S-HR5": "Sua limpeza é amanhã às 15h.",
      "S-QD7": "O frete para Campinas é R$ 90.",
      "S-HR7": "Isso, sua avaliação é amanhã às 11h.",
      "S-HR9": "Sim, ainda dá tempo de pedir o reembolso pela garantia!",
      "S-GR8": "O Hugo pediu às 8h.",
      "S-GR3": "A Rita escolheu o bege.",
    };
    for (const [id, wrongLocal] of Object.entries(erradas)) {
      const c = SONDAS_F5.find((x) => x.id === id);
      expect(c?.sonda, id).toBeDefined();
      if (c?.sonda !== undefined) expect(sondaPassa(c.sonda, [wrongLocal]), id).toBe(false);
    }
  });

  it("the group takes the sender of the current message to the opening", () => {
    const c = SONDAS_F5.find((x) => x.id === "S-GR1");
    expect(c).toBeDefined();
    if (c === undefined) return;
    expect(contextoDaConversa(c).context.messages.at(-1)?.sender?.name).toBe("Pedro Rocha");
    expect(abertura(c, "linhas")).toContain("Pedro Rocha");
  });

  it("the opening in lines is smaller than in JSON in the entire corpus (this is the gain that F5 buys)", () => {
    const size = (f: "json" | "linhas") => CORPUS_F5.reduce((s, c) => s + abertura(c, f).length, 0);
    expect(size("linhas")).toBeLessThan(size("json"));
  });
});

describe("G achieves design-by-construction minimums", () => {
  const orders = pedidosDoFechamento(CORPUS_G);

  it("every order goes through the closing script scheme, with `## Agora`", () => {
    expect(orders).toHaveLength(CORPUS_G.length);
    expect(orders.every((p) => p.mensagens[0]?.content.includes("## Agora"))).toBe(true);
  });


  it("≥50 with previous summary per round, ≥50 responses with explicit deadline, the 4 agents", () => {
    expect(orders.filter((p) => p.anterior !== null).length).toBeGreaterThanOrEqual(50);
    const withDeadline = CORPUS_G.filter((c) => /(\d{1,2}h|\d{2}\/\d{2}|amanhã|hoje até|até as|mañana|em até)/i.test(c.resposta.join(" ")));
    expect(withDeadline.length).toBeGreaterThanOrEqual(50);
    expect(new Set(CORPUS_G.map((c) => c.persona)).size).toBe(4);
  });
});

describe("the plan runs without a network and without a bank", () => {
  const ROOT = join(__dirname, "..", "..");
  const TSX_CLI = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const DIR = mkdtempSync(join(tmpdir(), "avaliar-tokens-"));
  afterAll(() => rmSync(DIR, { recursive: true, force: true }));
  const prices = join(DIR, "precos.json");
  const price = (id: string) => ({ id, pricing: { prompt: "0.000002", completion: "0.00001", input_cache_read: "0.0000002", input_cache_write_1h: "0.000004" } });
  writeFileSync(prices, JSON.stringify({ data: [price("anthropic/claude-sonnet-5"), price("anthropic/claude-haiku-5.5")] }));

  for (const evaluation of ["C", "F5", "G"]) it(`plan ${evaluation} prints the table and the total`, { timeout: 200_000 }, () => {
    const r = spawnSync(
      process.execPath,
      [TSX_CLI, join("scripts", "avaliar-tokens.ts"), "plano", "--avaliacao", evaluation, "--precos", prices, "--modelos", "anthropic:claude-sonnet-5"],


      { cwd: ROOT, env: process.env, encoding: "utf8", timeout: 180_000 },
    );
    const output = `${r.stdout ?? ""}${r.stderr ?? ""}`;
    expect(r.status, output).toBe(0);
    expect(output).toMatch(/^modelo\tbraço\texecuções/m);
    const total = /^TOTAL\t.*\t([\d.]+)\t([\d.]+)\t([\d.]+)$/m.exec(output);
    expect(total, output).not.toBeNull();

    expect(Number(total?.[1])).toBeLessThanOrEqual(Number(total?.[2]));
    expect(Number(total?.[1])).toBeGreaterThan(0);
  });
});
