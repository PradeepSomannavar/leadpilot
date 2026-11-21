import fs from "node:fs";
import path from "node:path";
import { describe, expect, expectTypeOf, it } from "vitest";

import type { Database } from "@/lib/database.types";

const RAIZ = process.cwd();

const DONO_DA_LEITURA = path.join(RAIZ, "lib", "agenda", "ocupacao-externa.ts");

const CAMINHOS_ATE_A_TELA = [
  DONO_DA_LEITURA,
  path.join(RAIZ, "app", "app", "agenda"),
  path.join(RAIZ, "app", "api", "v1", "agenda"),
];

function arquivos(alvo: string): string[] {
  if (!fs.existsSync(alvo)) return [];
  if (fs.statSync(alvo).isFile()) return /\.tsx?$/.test(alvo) ? [alvo] : [];
  return fs.readdirSync(alvo, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(alvo, e.name);
    if (e.isDirectory()) return arquivos(p);
    return e.isFile() && /\.tsx?$/.test(p) ? [p] : [];
  });
}

/** Apaga o conteúdo de linhas que são só comentário, preservando as quebras. */
function semComentarios(fonte: string): string {
  return fonte
    .split("\n")
    .map((l) => (/^\s*(\/\/|\/\*|\*)/.test(l) ? "" : l))
    .join("\n");
}

const RELACOES_DO_ESPELHO = /\.from\("calendar_(?:selected_)?external_events"\)([\s\S]*?);/g;

const CHAMADA_DA_FUNCAO_DO_DONO = /\.rpc\(\s*"fn_agenda_ocupacao_google_do_dono"/;

const CAMPOS_DE_CONTEUDO_DO_EVENTO = /\b(?:title|summary|description|location)\b/g;

const CAMPOS_DO_BLOCO_DA_TELA = ["id", "donoId", "iniciaEm", "terminaEm"];

/** A interface que o módulo entrega a quem desenha, sem os comentários. */
const DECLARACAO_DO_BLOCO = /export interface BlocoExternoDaTela \{([\s\S]*?)\n\}/;

function consultasDeEventoExterno(): Array<{ caminho: string; onde: string; colunas: string | null }> {
  const out: Array<{ caminho: string; onde: string; colunas: string | null }> = [];
  for (const caminho of CAMINHOS_ATE_A_TELA) {
    for (const arquivo of arquivos(caminho)) {
      const fonte = semComentarios(fs.readFileSync(arquivo, "utf8"));
      const rel = path.relative(RAIZ, arquivo);
      for (const m of fonte.matchAll(RELACOES_DO_ESPELHO)) {
        const cadeia = m[1] ?? "";
        const sel = /\.select\(\s*"([^"]*)"/.exec(cadeia);
        out.push({
          caminho: path.relative(RAIZ, caminho),
          onde: `${rel}:${fonte.slice(0, m.index ?? 0).split("\n").length}`,
          colunas: sel?.[1] ?? null,
        });
      }
    }
  }
  return out;
}

describe("a ocupação do Google não leva o nome do evento para a tela", () => {
  it("o DONO da leitura busca a ocupação pela função do dono (senão o gate mede o vazio)", () => {
    const fonte = semComentarios(fs.readFileSync(DONO_DA_LEITURA, "utf8"));
    const dono = path.relative(RAIZ, DONO_DA_LEITURA);

    expect(
      CHAMADA_DA_FUNCAO_DO_DONO.test(fonte),
      `nenhuma chamada a \`fn_agenda_ocupacao_google_do_dono\` em ${dono} — ou a ocupação ` +
        `deixou de ser buscada, ou ela mudou de endereço de novo e este gate ficou cego.`,
    ).toBe(true);
  });

  it("o dono da leitura não NOMEIA campo de conteúdo do evento (não pedir)", () => {
    const fonte = semComentarios(fs.readFileSync(DONO_DA_LEITURA, "utf8"));
    const dono = path.relative(RAIZ, DONO_DA_LEITURA);

    const achados = [...fonte.matchAll(CAMPOS_DE_CONTEUDO_DO_EVENTO)].map(
      (m) => `${dono}:${fonte.slice(0, m.index ?? 0).split("\n").length} → ${m[0]}`,
    );

    expect(
      achados,
      `${dono} passou a nomear um campo de CONTEÚDO do evento externo. A agenda conectada é ` +
        "PESSOAL de quem atende e a tela da Agenda é multi-tenant, vista por gestor: 'consulta " +
        "médica', 'terapia', 'entrevista' apareceriam para o chefe. A função " +
        "`fn_agenda_ocupacao_google_do_dono` devolve ocupação (início, fim, transparência, " +
        "situação) de propósito — nem `id`, nem título. Se a decisão mudou, ela é POR " +
        "ORGANIZAÇÃO e com aviso de quem vê, e este teste muda junto, para a decisão ser " +
        "tomada por gente.",
    ).toEqual([]);
  });

  it("o bloco entregue à tela declara só QUANDO e DE QUEM (não devolver)", () => {
    const fonte = semComentarios(fs.readFileSync(DONO_DA_LEITURA, "utf8"));
    const dono = path.relative(RAIZ, DONO_DA_LEITURA);
    const corpo = DECLARACAO_DO_BLOCO.exec(fonte)?.[1];

    // Controle do instrumento: interface renomeada ou movida deixaria a
    // varredura medindo o vazio e o gate verde sem ter olhado.
    expect(
      corpo,
      `não achei \`export interface BlocoExternoDaTela\` em ${dono} — o bloco entregue à tela ` +
        "mudou de nome ou de arquivo, e este gate ficou cego.",
    ).toBeTypeOf("string");

    const campos = [...(corpo ?? "").matchAll(/^\s*(\w+)\??:/gm)].map((m) => m[1] ?? "");
    expect(campos.length, `nenhum campo lido de \`BlocoExternoDaTela\` em ${dono}`).toBeGreaterThan(0);

    expect(
      campos.filter((campo) => !CAMPOS_DO_BLOCO_DA_TELA.includes(campo)),
      `\`BlocoExternoDaTela\` ganhou campo fora de ${JSON.stringify(CAMPOS_DO_BLOCO_DA_TELA)}. ` +
        "O bloco descreve QUANDO o horário está tomado e DE QUEM é a agenda — nunca O QUÊ está " +
        "marcado. Campo de conteúdo (título, descrição, local, convidados) atravessando aqui é a " +
        "exposição que este arquivo inteiro existe para impedir. Campo novo de FORMA (dia " +
        "inteiro, fuso) é legítimo: acrescente-o à lista acima, e a revisão passa a ver a " +
        "decisão.",
    ).toEqual([]);
  });

  it("o retorno da função não oferece `title` — o contrato do banco preso no tipo", () => {
    type RetornoDaFuncao =
      Database["public"]["Functions"]["fn_agenda_ocupacao_google_do_dono"]["Returns"][number];

    expectTypeOf<RetornoDaFuncao>().not.toHaveProperty("title");
    // Controle: o tipo não virou vazio — a linha acima passaria por acidente.
    expectTypeOf<RetornoDaFuncao>().toHaveProperty("starts_at").toEqualTypeOf<string>();
    expectTypeOf<RetornoDaFuncao>().toHaveProperty("transparency").toEqualTypeOf<string>();
  });

  it("nenhuma delas pede a coluna `title`", () => {
    const comTitulo = consultasDeEventoExterno()
      .filter((c) => c.colunas !== null && /\btitle\b/.test(c.colunas))
      .map((c) => `${c.onde} → select("${c.colunas}")`);

    expect(
      comTitulo,
      "A tela da Agenda passou a pedir o `title` do evento externo. A agenda conectada é " +
        "PESSOAL de quem atende e esta tela é multi-tenant, vista por gestor: o nome de um " +
        "compromisso particular — 'consulta médica', 'terapia', 'entrevista' — apareceria " +
        "para o chefe. A coluna existe e guarda nome de sincronizações antigas; o que não pode é ela atravessar " +
        "para cá. Se a decisão mudou, ela é POR ORGANIZAÇÃO e com aviso de quem vê, e este " +
        "teste muda junto — de propósito, para a decisão ser tomada por gente.",
    ).toEqual([]);
  });

  it("a sonda enxerga o `title` quando ele aparece — controle positivo", () => {
    const padrao = /\btitle\b/;
    expect(padrao.test("id, starts_at, ends_at, status")).toBe(false);
    expect(padrao.test("id, title, starts_at")).toBe(true);
    // E a relação: a leitura da tela passa pela VIEW. Uma regex que casasse só
    // a tabela devolveria vazio para as duas leituras reais.
    for (const relacao of ["calendar_external_events", "calendar_selected_external_events"]) {
      expect([...`.from("${relacao}").select("id");`.matchAll(RELACOES_DO_ESPELHO)]).toHaveLength(1);
    }

    // E as duas sondas do caminho da RPC, pelo mesmo motivo: elas afirmam
    // AUSÊNCIA, e uma regex quebrada afirmaria a ausência sem ter olhado.
    expect("  starts_at: string;".match(CAMPOS_DE_CONTEUDO_DO_EVENTO)).toBeNull();
    expect("  titulo: linha.title ?? null,".match(CAMPOS_DE_CONTEUDO_DO_EVENTO)).toEqual(["title"]);
    // `\b` não pode deixar passar o nome dentro de outro identificador.
    expect("  const tituloDoEvento = 1;".match(CAMPOS_DE_CONTEUDO_DO_EVENTO)).toBeNull();

    const corpoFalso = DECLARACAO_DO_BLOCO.exec(
      'export interface BlocoExternoDaTela {\n  id: string;\n  titulo?: string | null;\n}\n',
    )?.[1];
    expect([...(corpoFalso ?? "").matchAll(/^\s*(\w+)\??:/gm)].map((m) => m[1] ?? "")).toEqual([
      "id",
      "titulo",
    ]);
  });
});
