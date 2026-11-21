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

/** O MESMO instante na forma do cliente REST (PostgREST/jsonb): string ISO. */
export const CHEGADA_TEXTO = new Date(CHEGADA_MS).toISOString();

/** Um instante diferente, para a régua que cai num padrão quando não vê nada. */
export const OUTRO_INSTANTE = "2026-11-04T12:00:00.000Z";

export const IDS_DO_CASO = {
  organizacao: "ee390000-0000-4000-8000-000000000101",
  contato: "ee390000-0000-4000-8000-000000000102",
  sessao: "ee390000-0000-4000-8000-000000000103",
  conversa: "ee390000-0000-4000-8000-000000000104",
} as const;

/** Como a régua recebe o instante. */
export type EntradaDaRegua =
  /** Recebe o valor já lido — a borda de leitura propriamente dita. */
  | "valor"
  /** Lê do banco por conta própria (o valor cru é o que a consulta devolve). */
  | "consulta";

export interface ReguaDeData {
  /** Nome da função exportada — é a chave que o invariante cita no RED. */
  nome: string;
  /** `arquivo:linha` da declaração. O invariante confere que ainda existe ali. */
  onde: string;
  entrada: EntradaDaRegua;
  exercitar: (valorCru: unknown) => boolean | Promise<boolean>;
}

const mesmoInstante = (texto: string | null): boolean =>
  texto !== null && Date.parse(texto) === CHEGADA_MS;

export function reguasDeData(pool: pg.Pool): ReguaDeData[] {
  return [
    {
      nome: "midiaDerivavelPendente",
      onde: "lib/agent-engine/edge/crm/midia-derivavel.ts:102",
      entrada: "consulta",
      exercitar: async () => {
        const pendente = await midiaDerivavelPendente(pool, {
          organizationId: IDS_DO_CASO.organizacao,
          conversationId: IDS_DO_CASO.conversa,
        });
        return pendente !== null && mesmoInstante(pendente.quando);
      },
    },
    {
      nome: "instanteDoBanco",
      onde: "lib/tempo/agora.ts:171",
      // A borda canônica: `Date` (pg) e string (PostgREST/jsonb) viram o MESMO
      // ISO 8601. É o normalizador que a mensagem de erro do RED recomenda.
      entrada: "valor",
      exercitar: (valorCru) => mesmoInstante(instanteDoBanco(valorCru)),
    },
    {
      nome: "falasDoSnapshot",
      onde: "lib/agent-engine/agent/conversa-do-caso/leitura.ts:199",
      entrada: "valor",
      exercitar: (valorCru) => {
        const falas = falasDoSnapshot(
          { last_messages: [{ direction: "inbound", body: "oi", sent_at: valorCru }] },
          OUTRO_INSTANTE,
        );
        return falas.length === 1 && mesmoInstante(falas[0]!.quando);
      },
    },
    {
      nome: "normalizarInstante",
      onde: "lib/ai/elegibilidade/gate.ts:238",
      // O normalizador compartilhado dos DOIS transportes do gate de
      // elegibilidade (`Date` | string | number | `'infinity'`).
      entrada: "valor",
      exercitar: (valorCru) => {
        const r = normalizarInstante(valorCru as Date | string | number | null | undefined);
        return r instanceof Date && r.getTime() === CHEGADA_MS;
      },
    },
    {
      nome: "diaDoValor",
      onde: "lib/followup/condicao-por-data.ts:62",
      entrada: "valor",
      exercitar: (valorCru) => {
        const dia = diaDoValor(valorCru);
        return dia !== null && dia.ano === 2026 && dia.mes === 11 && dia.dia === 4;
      },
    },
    {
      nome: "estaPresente",
      onde: "lib/atendimento/presenca.ts:84",
      // `users.last_heartbeat_at` (timestamptz). Recusar o `Date` marcaria todo
      // atendente como ausente — e a presença decide para quem o turno roteia.
      entrada: "valor",
      exercitar: (valorCru) =>
        estaPresente(valorCru as string | Date | null | undefined, new Date(CHEGADA_MS + 60_000)),
    },
    {
      nome: "acaoDaAgenda",
      onde: "lib/channels/agenda-de-pausa.ts:70",
      entrada: "valor",
      exercitar: (valorCru) =>
        acaoDaAgenda(
          {
            starts_at: valorCru as string,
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
      exercitar: (valorCru) => mesmoInstante(serializarValor(valorCru, "0x") as string | null),
    },
    {
      nome: "diaDoPrazo",
      onde: "lib/lgpd/sla.ts:117",
      // `due_at` (o dia civil do prazo de LGPD). O comentário da própria função
      // registra por que não se passa esse instante por formatador com fuso.
      entrada: "valor",
      exercitar: (valorCru) => diaDoPrazo(valorCru as string | Date | null | undefined) === "2026-11-04",
    },
    {
      nome: "camposAlterados",
      onde: "lib/leads/campos-alterados.ts:56",
      entrada: "valor",
      exercitar: (valorCru) =>
        camposAlterados({ due_date: valorCru }, { due_date: new Date(CHEGADA_MS) }).length === 0,
    },
    {
      nome: "precisaRenovar",
      onde: "lib/agenda/google/oauth.ts:338",
      entrada: "valor",
      exercitar: (valorCru) =>
        precisaRenovar(
          valorCru as string | Date | null | undefined,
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

/** Onde mora código de produção. `tests/` fica de fora: lá a string é o dado. */
const DIRETORIOS = ["lib", "app", "workers", "scripts", "hooks", "components"];

export interface SitioComDate {
  arquivo: string;
  /** Linhas com `x instanceof Date`, na fonte — comentário não é nó de AST. */
  linhas: number[];
}

function arquivosDeCodigo(dir: string, raiz: string): string[] {
  const saida: string[] = [];
  for (const entrada of readdirSync(join(raiz, dir), { withFileTypes: true })) {
    const caminho = join(dir, entrada.name);
    if (entrada.isDirectory()) {
      if (entrada.name === "node_modules") continue;
      saida.push(...arquivosDeCodigo(caminho, raiz));
      continue;
    }
    if (!/\.tsx?$/.test(entrada.name)) continue;
    if (entrada.name.endsWith(".test.ts") || entrada.name.endsWith(".test.tsx")) continue;
    if (entrada.name.endsWith(".d.ts")) continue;
    saida.push(caminho);
  }
  return saida;
}

export function linhasQueRamoamPorDate(fonte: string): number[] {
  const sf = ts.createSourceFile("regua.ts", fonte, ts.ScriptTarget.ES2022, true);
  const linhas: number[] = [];
  const visitar = (no: ts.Node): void => {
    if (
      ts.isBinaryExpression(no) &&
      no.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword &&
      ts.isIdentifier(no.right) &&
      no.right.text === "Date"
    ) {
      linhas.push(sf.getLineAndCharacterOfPosition(no.getStart(sf)).line + 1);
    }
    ts.forEachChild(no, visitar);
  };
  visitar(sf);
  return linhas;
}

/** Varre a árvore de produção atrás dos arquivos que tratam os dois transportes. */
export function sitiosQueRamoamPorDate(raiz: string = process.cwd()): SitioComDate[] {
  const achados: SitioComDate[] = [];
  for (const dir of DIRETORIOS) {
    let caminhos: string[];
    try {
      caminhos = arquivosDeCodigo(dir, raiz);
    } catch {
      // Diretório que não existe nesta árvore (ex.: `components` em repo
      // só-servidor) não é ausência de régua.
      continue;
    }
    for (const caminho of caminhos) {
      const linhas = linhasQueRamoamPorDate(readFileSync(join(raiz, caminho), "utf8"));
      if (linhas.length === 0) continue;
      achados.push({ arquivo: caminho.split(sep).join("/"), linhas });
    }
  }
  return achados;
}
