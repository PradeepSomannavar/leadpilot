import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function files(dir: string, ext: RegExp): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : files(p, ext);
    return e.isFile() && ext.test(p) ? [p] : [];
  });
}

interface Control {
  onde: string;
  prop: string;
}

/** `disabled={!onAlgo}` inside `components/**`. */
function controlsThatDependOfCallback(): Control[] {
  const out: Control[] = [];
  for (const file of files(path.join(ROOT, "components"), /\.tsx$/)) {
    const source = fs.readFileSync(file, "utf8");
    const rel = path.relative(ROOT, file);
    for (const m of source.matchAll(/disabled=\{!\s*(on[A-Z][A-Za-z0-9]*)\s*\}/g)) {
      const prop = m[1] as string;
      const row = source.slice(0, m.index ?? 0).split("\n").length;


      if (!new RegExp(`\\b${prop}\\?\\s*:`).test(source)) continue;
      out.push({ onde: `${rel}:${row}`, prop });
    }
  }
  return out;
}


function propsConnectedInProduct(): Set<string> {
  const connected = new Set<string>();
  for (const file of files(path.join(ROOT, "app", "app"), /\.tsx$/)) {
    const source = fs.readFileSync(file, "utf8");
    for (const m of source.matchAll(/\b(on[A-Z][A-Za-z0-9]*)=\{/g)) connected.add(m[1] as string);
  }
  return connected;
}

export function isSilent(tagButton: string, previous: string): boolean {
  if (/\bonClick\b|\basChild\b|type="submit"/.test(tagButton)) return false;
  if (/\bdisabled\b/.test(tagButton) && /\btitle=/.test(tagButton)) return false;
  if (/<[A-Za-z]*Trigger\b[^>]*\basChild\b[^>]*>\s*$/.test(previous.trimEnd())) return false;
  return true;
}

function buttonsMudos(): Array<{ onde: string }> {
  const out: Array<{ onde: string }> = [];
  for (const file of files(path.join(ROOT, "components"), /\.tsx$/)) {
    const source = fs.readFileSync(file, "utf8");
    const rows = source.split("\n");
    const rel = path.relative(ROOT, file);
    for (const m of source.matchAll(/<Button\b(?:[^>]|\n)*?>/g)) {
      const n = source.slice(0, m.index ?? 0).split("\n").length;
      const previous = rows.slice(Math.max(0, n - 3), n - 1).join("\n");
      if (isSilent(m[0], previous)) out.push({ onde: `${rel}:${n}` });
    }
  }
  return out;
}


const MUDOS_JUSTIFICADOS: Record<string, string> = {};

const CONTROLS = controlsThatDependOfCallback();
const CONNECTED = propsConnectedInProduct();

const JUSTIFICADOS: Record<string, string> = {};

describe("no buttons turn gray due to lack of wiring", () => {
  it("the scan sees both sides (otherwise it measures the void)", () => {
    expect(CONTROLS.length, "nenhum `disabled={!onAlgo}` encontrado").toBeGreaterThanOrEqual(4);
    expect(CONNECTED.size, "nenhuma callback encontrada em app/app").toBeGreaterThanOrEqual(20);
  });

  it("the probe requires an OPTIONAL prop — mandatory, does not turn gray due to absence", () => {
    expect(/\bonSalvar\?\s*:/.test("  onSalvar?: () => void;")).toBe(true);
    expect(/\bonSalvar\?\s*:/.test("  onSalvar: () => void;")).toBe(false);
  });

  it("no button is MUTE — without onClick and without anyone giving it behavior", () => {
    const mudos = buttonsMudos().filter((b) => !(b.onde in MUDOS_JUSTIFICADOS));
    expect(
      mudos.map((b) => b.onde),
      "Botão sem `onClick` não fica cinza: ele parece ATIVO, o cursor vira mãozinha, e o " +
        "clique não faz nada — o usuário conclui que o produto está quebrado e não tem o " +
        "que reportar além de \"não acontece nada\". Foi o \"Ver na agenda\" da v1.8.0. " +
        "Ligue o handler, ou desabilite COM o motivo à vista (`disabled` + `title`), que é " +
        "o padrão desta casa.",
    ).toEqual([]);
  });

  it("the mute button probe distinguishes the four legitimate forms", () => {
    expect(isSilent('<Button size="sm">Ver</Button>', "")).toBe(true);
    expect(isSilent('<Button onClick={x}>Ver</Button>', "")).toBe(false);
    expect(isSilent('<Button asChild><Link href="/x">Ver</Link></Button>', "")).toBe(false);
    expect(isSilent('<Button type="submit">Salvar</Button>', "")).toBe(false);


    expect(isSilent('<Button disabled title="ainda não implementado">X</Button>', "")).toBe(false);


    expect(isSilent('<Button size="sm">Mover…</Button>', "<DropdownMenuTrigger asChild>")).toBe(false);
  });

  it("every callback that deletes a button is passed through some screen of the product", () => {
    const mortos = CONTROLS.filter(
      (c) => !CONNECTED.has(c.prop) && !(c.prop in JUSTIFICADOS),
    ).map((c) => `${c.onde} → ${c.prop}`);

    expect(
      mortos,
      "Botão com `disabled={!callback}` e NENHUMA tela de `app/app/**` passando a " +
        "callback nasce cinza em toda linha, de toda organização, para sempre — e a " +
        "ausência tem cara de permissão, não de defeito. Este repo já pagou por isso " +
        "três vezes (PR #295 com cinco de uma vez; remarcar/cancelar; realizado/faltou). " +
        "Ligue o fio, ou declare em JUSTIFICADOS com o motivo. Passar a callback só na " +
        "vitrine NÃO conta: ela não liga nada para quem usa o produto.",
    ).toEqual([]);
  });
});
