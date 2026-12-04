import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";

import ts from "typescript";
import type pg from "pg";

import { precisaRenovar } from "@/lib/agenda/google/oauth";
import { falasDoSnapshot } from "@/lib/agent-engine/agent/conversa-do-caso/leitura";
import { midiaDerivavelPendente } from "@/lib/agent-engine/edge/crm/midia-derivavel";
import { normalizarInstante } from "@/lib/ai/elegibilidade/gate";
import { estaPresente } from "@/lib/atendimento/presenca";
import { acaoDaAgenda } from "@/lib/channels/agenda-de-pausa";
import { serializarValor } from "@/lib/external-db/montagem";
import { diaDoValor } from "@/lib/followup/condicao-por-data";
import { camposAlterados } from "@/lib/leads/campos-alterados";
import { diaDoPrazo } from "@/lib/lgpd/sla";
import { instanteDoBanco } from "@/lib/tempo/agora";

export const CHEGADA = "2026-11-04T09:10:00.123Z";
export const CHEGADA_MS = Date.parse(CHEGADA);


export const CHEGADA_TEXTO = new Date(CHEGADA_MS).toISOString();


export const OUTRO_INSTANTE = "2026-11-04T12:00:00.000Z";

export const IDS_DO_CASO = {
  organizacao: "ee390000-0000-4000-8000-000000000101",
  contato: "ee390000-0000-4000-8000-000000000102",
  sessao: "ee390000-0000-4000-8000-000000000103",
  conversa: "ee390000-0000-4000-8000-000000000104",
} as const;


export type EntradaDaRegua =

  | "valor"

  | "consulta";

export interface ReguaDeData {

  nome: string;

  onde: string;
  entrada: EntradaDaRegua;
  exercitar: (valueRaw: unknown) => boolean | Promise<boolean>;
}

const sameInstante = (text: string | null): boolean =>
  text !== null && Date.parse(text) === CHEGADA_MS;

export function reguasDeData(pool: pg.Pool): ReguaDeData[] {
  return [
    {
      nome: "midiaDerivavelPendente",
      onde: "lib/agent-engine/edge/crm/midia-derivavel.ts:102",
      entrada: "consulta",
      exercitar: async () => {
        const pending = await midiaDerivavelPendente(pool, {
          organizationId: IDS_DO_CASO.organizacao,
          conversationId: IDS_DO_CASO.conversa,
        });
        return pending !== null && sameInstante(pending.quando);
      },
    },
    {
      nome: "instanteDoBanco",
      onde: "lib/tempo/agora.ts:171",


      entrada: "valor",
      exercitar: (valueRaw) => sameInstante(instanteDoBanco(valueRaw)),
    },
    {
      nome: "falasDoSnapshot",
      onde: "lib/agent-engine/agent/conversa-do-caso/leitura.ts:199",
      entrada: "valor",
      exercitar: (valueRaw) => {
        const speeches = falasDoSnapshot(
          { last_messages: [{ direction: "inbound", body: "oi", sent_at: valueRaw }] },
          OUTRO_INSTANTE,
        );
        return speeches.length === 1 && sameInstante(speeches[0]!.quando);
      },
    },
    {
      nome: "normalizarInstante",
      onde: "lib/ai/elegibilidade/gate.ts:238",


      entrada: "valor",
      exercitar: (valueRaw) => {
        const r = normalizarInstante(valueRaw as Date | string | number | null | undefined);
        return r instanceof Date && r.getTime() === CHEGADA_MS;
      },
    },
    {
      nome: "diaDoValor",
      onde: "lib/followup/condicao-por-data.ts:62",
      entrada: "valor",
      exercitar: (valueRaw) => {
        const day = diaDoValor(valueRaw);
        return day !== null && day.ano === 2026 && day.mes === 11 && day.dia === 4;
      },
    },
    {
      nome: "estaPresente",
      onde: "lib/atendimento/presenca.ts:84",


      entrada: "valor",
      exercitar: (valueRaw) =>
        estaPresente(valueRaw as string | Date | null | undefined, new Date(CHEGADA_MS + 60_000)),
    },
    {
      nome: "acaoDaAgenda",
      onde: "lib/channels/agenda-de-pausa.ts:70",
      entrada: "valor",
      exercitar: (valueRaw) =>
        acaoDaAgenda(
          {
            starts_at: valueRaw as string,
            ends_at: "2026-11-04T10:10:00.123Z",
            status: "scheduled",
          },
          new Date(CHEGADA_MS - 3_600_000),
        ) === "aguardando",
    },
    {
      nome: "serializarValor",
      onde: "lib/external-db/montagem.ts:189",
      entrada: "valor",
      exercitar: (valueRaw) => sameInstante(serializarValor(valueRaw, "0x") as string | null),
    },
    {
      nome: "diaDoPrazo",
      onde: "lib/lgpd/sla.ts:117",


      entrada: "valor",
      exercitar: (valueRaw) => diaDoPrazo(valueRaw as string | Date | null | undefined) === "2026-11-04",
    },
    {
      nome: "camposAlterados",
      onde: "lib/leads/campos-alterados.ts:56",
      entrada: "valor",
      exercitar: (valueRaw) =>
        camposAlterados({ due_date: valueRaw }, { due_date: new Date(CHEGADA_MS) }).length === 0,
    },
    {
      nome: "precisaRenovar",
      onde: "lib/agenda/google/oauth.ts:338",
      entrada: "valor",
      exercitar: (valueRaw) =>
        precisaRenovar(
          valueRaw as string | Date | null | undefined,
          new Date(CHEGADA_MS - 3_600_000),
          5 * 60_000,
        ) === false,
    },
  ];
}

export const FORA_DA_LISTA: readonly { arquivo: string; motivo: string }[] = [
  {
    arquivo: "lib/agent-engine/agent/inbound-turn.ts",
    motivo:
      "é a ESCRITA do snapshot do caso (`sent_at instanceof Date ? toISOString : String`), não uma régua de leitura; quem decide a hora na leitura é `falasDoSnapshot`, coberto",
  },
  {
    arquivo: "lib/agent-engine/edge/crm/session-watchdog.ts",
    motivo:
      "o `instanceof Date` ali é a régua do `'infinity'` do `run_after` (`Date | 'infinity'`), não teste de transporte: um número é recusado de propósito",
  },
  {
    arquivo: "lib/auth/politica-mfa.ts",
    motivo:
      "`dataValida` é helper PRIVADO sobre `organizations.settings` (jsonb escrito pelo app): o valor é string por construção e o `Date` é defensivo — a borda pública não recebe `unknown`",
  },
  {
    arquivo: "lib/escalacao/atendimento-manual.ts",
    motivo:
      "consome `normalizarInstante` (lib/ai/elegibilidade/gate.ts, na lista) e só desembrulha o `Date` que ele devolve; não lê data crua",
  },
  {
    arquivo: "lib/followup/retorno-pg.ts",
    motivo:
      "helper privado `iso` do adaptador `pg` do retorno: normaliza na leitura da linha para o contrato string de `RetornoAgendado`, exercitado pelos testes do motor de follow-up",
  },
  {
    arquivo: "lib/followup/turn-bridge.ts",
    motivo:
      "helper privado `toIso` do adaptador `pg` do turno: mesma normalização de borda do irmão acima, para o contrato string de `EnrollmentRow`",
  },
  {
    arquivo: "scripts/demandas-derivadas-de-arquivada.leitura.ts",
    motivo:
      "leitor de PLANILHA (CSV de importação), não de banco: o valor chega string e o `Date` é defensivo para quem chamar com uma célula já convertida",
  },
];


const DIRETORIOS = ["lib", "app", "workers", "scripts", "hooks", "components"];

export interface SitioComDate {
  arquivo: string;

  linhas: number[];
}

function filesOfCode(dir: string, root: string): string[] {
  const output: string[] = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") continue;
      output.push(...filesOfCode(path, root));
      continue;
    }
    if (!/\.tsx?$/.test(entry.name)) continue;
    if (entry.name.endsWith(".test.ts") || entry.name.endsWith(".test.tsx")) continue;
    if (entry.name.endsWith(".d.ts")) continue;
    output.push(path);
  }
  return output;
}

export function linhasQueRamoamPorDate(source: string): number[] {
  const sf = ts.createSourceFile("regua.ts", source, ts.ScriptTarget.ES2022, true);
  const rows: number[] = [];
  const visitar = (inValue: ts.Node): void => {
    if (
      ts.isBinaryExpression(inValue) &&
      inValue.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword &&
      ts.isIdentifier(inValue.right) &&
      inValue.right.text === "Date"
    ) {
      rows.push(sf.getLineAndCharacterOfPosition(inValue.getStart(sf)).line + 1);
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(sf);
  return rows;
}


export function sitiosQueRamoamPorDate(root: string = process.cwd()): SitioComDate[] {
  const achados: SitioComDate[] = [];
  for (const dir of DIRETORIOS) {
    let paths: string[];
    try {
      paths = filesOfCode(dir, root);
    } catch {


      continue;
    }
    for (const path of paths) {
      const rows = linhasQueRamoamPorDate(readFileSync(join(root, path), "utf8"));
      if (rows.length === 0) continue;
      achados.push({ arquivo: path.split(sep).join("/"), linhas: rows });
    }
  }
  return achados;
}
