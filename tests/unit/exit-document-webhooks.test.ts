// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { timestampedSignature } from "@/lib/automation/actions/call-webhook";

const GUIDE = readFileSync(
  join(process.cwd(), "docs", "integration", "webhooks-de-saida.md"),
  "utf8",
);

const VECTOR = {
  segredo: "segredo-de-exemplo-nao-use-em-producao",
  t: 1767225600,
  entrega: "209f529f-3a34-5ccb-9486-5e20cd48fb45",
  corpo:
    '{"event":"lead.created","occurred_at":"2026-01-01T00:00:00.000Z","happened_at":"2025-12-31T21:00:00.000Z","delivery_id":"209f529f-3a34-5ccb-9486-5e20cd48fb45","data":{"lead":{"id":"lead-1"}}}',
  v1: "bccb00c040649c7e2618d9cd4a3bc79ade96d5dd939c0fb11f26064c538e57a5",
  legada: "6aa08c69080a291fadcdd6913d78e79dbd2705a95b3cf87c8a0018491a1a8dab",
};


function tableVectorInGuide(): string[] {
  const section = GUIDE.split(/^## 7\. /m)[1]?.split(/^## /m)[0];
  if (!section) throw new Error("o guia não tem mais a seção 7 (vetor de referência)");
  return [...section.matchAll(/^\|[^|\n]*\| `([^\n]*)` \|\r?$/gm)].map((m) => m[1] ?? "");
}

function blockDoGuide(language: string, marcador: string): string {
  const blocks = [...GUIDE.matchAll(new RegExp("```" + language + "\\n([\\s\\S]*?)```", "g"))].map(
    (m) => m[1] ?? "",
  );
  const block = blocks.find((b) => b.includes(marcador));
  if (!block) throw new Error(`o guia não tem mais o bloco ${language} com "${marcador}"`);
  return block;
}

type Case = {
  nome: string;
  agora: number;
  corpo: string;
  entrega: string;

  assinatura: string | null;

  carimbo?: number;

  legada?: string;
  esperado: boolean;
};

const validates = `t=${VECTOR.t},v1=${VECTOR.v1}`;
const CASES: Case[] = [
  {
    nome: "válida, 10 s depois",
    agora: VECTOR.t + 10,
    corpo: VECTOR.corpo,
    entrega: VECTOR.entrega,
    assinatura: validates,
    esperado: true,
  },
  {
    nome: "válida, 300 s depois (limite)",
    agora: VECTOR.t + 300,
    corpo: VECTOR.corpo,
    entrega: VECTOR.entrega,
    assinatura: validates,
    esperado: true,
  },
  {
    nome: "velha: 301 s depois",
    agora: VECTOR.t + 301,
    corpo: VECTOR.corpo,
    entrega: VECTOR.entrega,
    assinatura: validates,
    esperado: false,
  },
  {
    nome: "do futuro: 301 s antes",
    agora: VECTOR.t - 301,
    corpo: VECTOR.corpo,
    entrega: VECTOR.entrega,
    assinatura: validates,
    esperado: false,
  },
  {
    nome: "corpo alterado",
    agora: VECTOR.t,
    corpo: VECTOR.corpo.replace("lead-1", "lead-2"),
    entrega: VECTOR.entrega,
    assinatura: validates,
    esperado: false,
  },
  {
    nome: "delivery trocado",
    agora: VECTOR.t,
    corpo: VECTOR.corpo,
    entrega: "00000000-0000-5000-8000-000000000000",
    assinatura: validates,
    esperado: false,
  },
  {
    nome: "v1 adulterado",
    agora: VECTOR.t,
    corpo: VECTOR.corpo,
    entrega: VECTOR.entrega,
    assinatura: `t=${VECTOR.t},v1=${"0".repeat(64)}`,
    esperado: false,
  },
  {
    nome: "chave desconhecida é ignorada",
    agora: VECTOR.t,
    corpo: VECTOR.corpo,
    entrega: VECTOR.entrega,
    assinatura: `${validates},v9=abc`,
    esperado: true,
  },
  {


    nome: "velha com X-Webhook-Timestamp trocado pela hora atual",
    agora: VECTOR.t + 86_400,
    corpo: VECTOR.corpo,
    entrega: VECTOR.entrega,
    assinatura: validates,
    carimbo: VECTOR.t + 86_400,
    esperado: false,
  },
  {

    nome: "sem X-Webhook-Signature, só com o legado válido",
    agora: VECTOR.t,
    corpo: VECTOR.corpo,
    entrega: VECTOR.entrega,
    assinatura: null,
    legada: VECTOR.legada,
    esperado: false,
  },
];


function headersDoCase(c: Case): Record<string, string> {
  const cab: Record<string, string> = { "x-webhook-delivery": c.entrega };
  if (c.assinatura !== null) cab["x-webhook-signature"] = c.assinatura;
  if (c.carimbo !== undefined) cab["x-webhook-timestamp"] = String(c.carimbo);
  if (c.legada !== undefined) cab["x-deskcomm-signature"] = c.legada;
  return cab;
}

describe("Output webhooks guide: examples check reference vector", () => {
  it("the table in §7 publishes exactly the VECTOR, and the issuer produces these signatures", () => {
    expect(tableVectorInGuide()).toEqual([
      VECTOR.segredo,
      String(VECTOR.t),
      VECTOR.entrega,
      VECTOR.corpo,
      `t=${VECTOR.t},v1=${VECTOR.v1}`,
      VECTOR.legada,
    ]);
    expect(timestampedSignature(VECTOR.segredo, VECTOR.t, VECTOR.entrega, VECTOR.corpo)).toBe(
      `t=${VECTOR.t},v1=${VECTOR.v1}`,
    );
    expect(createHmac("sha256", VECTOR.segredo).update(VECTOR.corpo).digest("hex")).toBe(
      VECTOR.legada,
    );
  });

  it("the example in Node, executed in a real node process", () => {
    const harness = `
const casos = JSON.parse(process.env.CASOS);
const saida = casos.map((c) => verificarWebhook({
  segredo: ${JSON.stringify(VECTOR.segredo)},
  cabecalhos: c.cabecalhos,
  corpoCru: c.corpo,
  agoraEmSegundos: c.agora,
}));
process.stdout.write(JSON.stringify(saida));
`;
    const output = execFileSync(process.execPath, ["--input-type=module"], {
      input: blockDoGuide("js", "export function verificarWebhook") + harness,
      env: {
        ...process.env,
        CASOS: JSON.stringify(CASES.map((c) => ({ ...c, cabecalhos: headersDoCase(c) }))),
      },
      encoding: "utf8",
    });
    expect(JSON.parse(output)).toEqual(CASES.map((c) => c.esperado));
  });

  const python = ["python3", "python"].find((cmd) => spawnSync(cmd, ["--version"]).status === 0);

  it.skipIf(!python)("the example in Python, when there is an interpreter", () => {
    const harness = `
import json, os, sys
casos = json.loads(os.environ["CASOS"])
saida = [
    verificar_webhook(
        ${JSON.stringify(VECTOR.segredo)},
        c["cabecalhos"],
        c["corpo"].encode(),
        c["agora"],
    )
    for c in casos
]
sys.stdout.write(json.dumps(saida))
`;
    const output = execFileSync(python as string, ["-"], {
      input: blockDoGuide("python", "def verificar_webhook") + harness,
      env: {
        ...process.env,
        CASOS: JSON.stringify(CASES.map((c) => ({ ...c, cabecalhos: headersDoCase(c) }))),
      },
      encoding: "utf8",
    });
    expect(JSON.parse(output)).toEqual(CASES.map((c) => c.esperado));
  });
});
