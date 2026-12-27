import fs from "node:fs";
import path from "node:path";
import { describe, expect, expectTypeOf, it } from "vitest";

import type { Database } from "@/lib/database.types";

const ROOT = process.cwd();

const OWNER_OF_READING = path.join(ROOT, "lib", "calendar", "external-busy-time.ts");

const PATHS_UNTIL_SCREEN = [
  OWNER_OF_READING,
  path.join(ROOT, "app", "app", "agenda"),
  path.join(ROOT, "app", "api", "v1", "agenda"),
];

function files(target: string): string[] {
  if (!fs.existsSync(target)) return [];
  if (fs.statSync(target).isFile()) return /\.tsx?$/.test(target) ? [target] : [];
  return fs.readdirSync(target, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(target, e.name);
    if (e.isDirectory()) return files(p);
    return e.isFile() && /\.tsx?$/.test(p) ? [p] : [];
  });
}


function withoutComments(source: string): string {
  return source
    .split("\n")
    .map((l) => (/^\s*(\/\/|\/\*|\*)/.test(l) ? "" : l))
    .join("\n");
}

const RELATIONS_MIRROR = /\.from\("calendar_(?:selected_)?external_events"\)([\s\S]*?);/g;

const CALL_OF_FUNCTION_OWNER = /\.rpc\(\s*"fn_calendar_owner_google_busy_time"/;

const FIELDS_OF_CONTENT_DO_EVENT = /\b(?:title|summary|description|location)\b/g;

const FIELDS_DO_BLOCK_OF_SCREEN = ["id", "donoId", "iniciaEm", "terminaEm"];


const DECLARATION_BLOCK = /export interface ExternalCalendarBlock \{([\s\S]*?)\n\}/;

function queriesOfEventExterno(): Array<{ caminho: string; onde: string; colunas: string | null }> {
  const out: Array<{ caminho: string; onde: string; colunas: string | null }> = [];
  for (const pathLocal of PATHS_UNTIL_SCREEN) {
    for (const file of files(pathLocal)) {
      const source = withoutComments(fs.readFileSync(file, "utf8"));
      const rel = path.relative(ROOT, file);
      for (const m of source.matchAll(RELATIONS_MIRROR)) {
        const chain = m[1] ?? "";
        const sel = /\.select\(\s*"([^"]*)"/.exec(chain);
        out.push({
          caminho: path.relative(ROOT, pathLocal),
          onde: `${rel}:${source.slice(0, m.index ?? 0).split("\n").length}`,
          colunas: sel?.[1] ?? null,
        });
      }
    }
  }
  return out;
}

describe("Google occupation does not bring the event name to the screen", () => {
  it("the OWNER of the reading seeks occupation by the owner's function (otherwise the gate measures the void)", () => {
    const source = withoutComments(fs.readFileSync(OWNER_OF_READING, "utf8"));
    const owner = path.relative(ROOT, OWNER_OF_READING);

    expect(
      CALL_OF_FUNCTION_OWNER.test(source),
      `nenhuma chamada a \`fn_calendar_owner_google_busy_time\` em ${owner} — ou a ocupação ` +
        `deixou de ser buscada, ou ela mudou de endereço de novo e este gate ficou cego.`,
    ).toBe(true);
  });

  it("the owner of the reading does not NAME the event content field (do not ask)", () => {
    const source = withoutComments(fs.readFileSync(OWNER_OF_READING, "utf8"));
    const owner = path.relative(ROOT, OWNER_OF_READING);

    const achados = [...source.matchAll(FIELDS_OF_CONTENT_DO_EVENT)].map(
      (m) => `${owner}:${source.slice(0, m.index ?? 0).split("\n").length} → ${m[0]}`,
    );

    expect(
      achados,
      `${owner} passou a nomear um campo de CONTEÚDO do evento externo. A agenda conectada é ` +
        "PESSOAL de quem atende e a tela da Agenda é multi-tenant, vista por gestor: 'consulta " +
        "médica', 'terapia', 'entrevista' apareceriam para o chefe. A função " +
        "`fn_calendar_owner_google_busy_time` devolve ocupação (início, fim, transparência, " +
        "situação) de propósito — nem `id`, nem título. Se a decisão mudou, ela é POR " +
        "ORGANIZAÇÃO e com aviso de quem vê, e este teste muda junto, para a decisão ser " +
        "tomada por gente.",
    ).toEqual([]);
  });

  it("the block delivered to the screen only states WHEN and WHOSE (do not return)", () => {
    const source = withoutComments(fs.readFileSync(OWNER_OF_READING, "utf8"));
    const owner = path.relative(ROOT, OWNER_OF_READING);
    const body = DECLARATION_BLOCK.exec(source)?.[1];



    expect(
      body,
      `não achei \`export interface ExternalCalendarBlock\` em ${owner} — o bloco entregue à tela ` +
        "mudou de nome ou de arquivo, e este gate ficou cego.",
    ).toBeTypeOf("string");

    const fields = [...(body ?? "").matchAll(/^\s*(\w+)\??:/gm)].map((m) => m[1] ?? "");
    expect(fields.length, `nenhum campo lido de \`ExternalCalendarBlock\` em ${owner}`).toBeGreaterThan(0);

    expect(
      fields.filter((field) => !FIELDS_DO_BLOCK_OF_SCREEN.includes(field)),
      `\`ExternalCalendarBlock\` ganhou campo fora de ${JSON.stringify(FIELDS_DO_BLOCK_OF_SCREEN)}. ` +
        "O bloco descreve QUANDO o horário está tomado e DE QUEM é a agenda — nunca O QUÊ está " +
        "marcado. Campo de conteúdo (título, descrição, local, convidados) atravessando aqui é a " +
        "exposição que este arquivo inteiro existe para impedir. Campo novo de FORMA (dia " +
        "inteiro, fuso) é legítimo: acrescente-o à lista acima, e a revisão passa a ver a " +
        "decisão.",
    ).toEqual([]);
  });

  it("function return does not offer `title` — the bank contract stuck in type", () => {
    type ReturnOfFunction =
      Database["public"]["Functions"]["fn_calendar_owner_google_busy_time"]["Returns"][number];

    expectTypeOf<ReturnOfFunction>().not.toHaveProperty("title");

    expectTypeOf<ReturnOfFunction>().toHaveProperty("starts_at").toEqualTypeOf<string>();
    expectTypeOf<ReturnOfFunction>().toHaveProperty("transparency").toEqualTypeOf<string>();
  });

  it("none of them ask for the `title` column", () => {
    const withTitulo = queriesOfEventExterno()
      .filter((c) => c.colunas !== null && /\btitle\b/.test(c.colunas))
      .map((c) => `${c.onde} → select("${c.colunas}")`);

    expect(
      withTitulo,
      "A tela da Agenda passou a pedir o `title` do evento externo. A agenda conectada é " +
        "PESSOAL de quem atende e esta tela é multi-tenant, vista por gestor: o nome de um " +
        "compromisso particular — 'consulta médica', 'terapia', 'entrevista' — apareceria " +
        "para o chefe. A coluna existe e guarda nome de sincronizações antigas; o que não pode é ela atravessar " +
        "para cá. Se a decisão mudou, ela é POR ORGANIZAÇÃO e com aviso de quem vê, e este " +
        "teste muda junto — de propósito, para a decisão ser tomada por gente.",
    ).toEqual([]);
  });

  it("the probe sees `title` when it appears — positive control", () => {
    const pattern = /\btitle\b/;
    expect(pattern.test("id, starts_at, ends_at, status")).toBe(false);
    expect(pattern.test("id, title, starts_at")).toBe(true);


    for (const relationship of ["calendar_external_events", "calendar_selected_external_events"]) {
      expect([...`.from("${relationship}").select("id");`.matchAll(RELATIONS_MIRROR)]).toHaveLength(1);
    }



    expect("  starts_at: string;".match(FIELDS_OF_CONTENT_DO_EVENT)).toBeNull();
    expect("  titulo: linha.title ?? null,".match(FIELDS_OF_CONTENT_DO_EVENT)).toEqual(["title"]);

    expect("  const tituloDoEvento = 1;".match(FIELDS_OF_CONTENT_DO_EVENT)).toBeNull();

    const bodyFalse = DECLARATION_BLOCK.exec(
      'export interface ExternalCalendarBlock {\n  id: string;\n  titulo?: string | null;\n}\n',
    )?.[1];
    expect([...(bodyFalse ?? "").matchAll(/^\s*(\w+)\??:/gm)].map((m) => m[1] ?? "")).toEqual([
      "id",
      "titulo",
    ]);
  });
});
