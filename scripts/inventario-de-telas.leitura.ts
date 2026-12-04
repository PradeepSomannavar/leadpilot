


export type LinhaDoInventario = {
  readonly numero: number;

  readonly secao: string;

  readonly rota: string;

  readonly prio: string;

  readonly realtime: boolean;
};


export type SecaoDoInventario = {
  readonly letra: string;
  readonly titulo: string;

  readonly declarado: number;

  readonly contadas: number;
};


export type TotaisDoInventario = {

  readonly intro: number;
  readonly total: number;
  readonly p0: number;
  readonly p1: number;
  readonly p2: number;
  readonly entregues: number;
  readonly realtime: number;
  readonly crossTenant: number;
};

export type Inventario = {
  readonly secoes: readonly SecaoDoInventario[];
  readonly linhas: readonly LinhaDoInventario[];
  readonly totais: TotaisDoInventario;

  readonly naoConstruido: readonly string[];

  readonly outroMecanismo: readonly string[];

  readonly linhasDoArquivo: number;
};


const MARKERS = {
  naoConstruido: "inventario:nao-construido",
  outroMecanismo: "inventario:outro-mecanismo",
} as const;


const LABELS = {
  total: "Total de telas únicas",
  p0: "P0",
  p1: "P1",
  p2: "P2",
  entregues: "Entregues",
  realtime: "Realtime obrigatório",
  crossTenant: "Cross-tenant (super-admin)",
} as const;

function numberOfLabel(text: string, label: string): number {


  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^-\\s+\\*\\*${escaped}\\*\\*[^:\\n]*:\\s*(\\d+)\\b`, "m");
  const found = re.exec(text);
  if (!found?.[1]) {
    throw new Error(
      `inventário: o Resumo não tem o rótulo "${label}". O parser mede pelo rótulo; ` +
        `sem ele a comparação seria 0 === 0 e passaria sobre nada.`,
    );
  }
  return Number(found[1]);
}

function listBetweenMarkers(textLocal: string, marker: string): string[] {
  const start = textLocal.indexOf(`<!-- ${marker}:inicio -->`);
  const end = textLocal.indexOf(`<!-- ${marker}:fim -->`);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(
      `inventário: marcadores de "${marker}" ausentes ou fora de ordem. ` +
        `Sem eles a lista é lida como vazia e a catraca deixa de vigiar.`,
    );
  }
  const block = textLocal.slice(start, end);
  const routes: string[] = [];
  for (const row of block.split("\n")) {
    const foundLocal = /^-\s+`(\/[^`]*)`/.exec(row.trim());
    if (foundLocal?.[1]) routes.push(foundLocal[1]);
  }
  return routes;
}


export function lerInventario(markdown: string): Inventario {
  const rowsOfFile = markdown.split("\n");
  const sections: SecaoDoInventario[] = [];
  const rows: LinhaDoInventario[] = [];

  let letterCurrent = "";
  let columns: string[] | null = null;
  let countedInSection = 0;


  const closeSection = () => {
    if (letterCurrent === "") return;
    const last = sections[sections.length - 1];
    if (last) {
      sections[sections.length - 1] = { ...last, contadas: countedInSection };
    }
    countedInSection = 0;
  };

  for (const raw of rowsOfFile) {
    const rowLocal = raw.trimEnd();

    const header = /^## ([A-Z])\.\s*(.+?)\((\d+) telas/.exec(rowLocal);
    if (header?.[1] && header[2] && header[3]) {
      closeSection();
      letterCurrent = header[1];
      columns = null;
      sections.push({
        letra: letterCurrent,
        titulo: header[2].trim(),
        declarado: Number(header[3]),
        contadas: 0,
      });
      continue;
    }

    if (rowLocal.startsWith("## ")) {
      closeSection();
      letterCurrent = "";
      columns = null;
      continue;
    }

    if (/^\|\s*#\s*\|/.test(rowLocal)) {
      columns = rowLocal
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((c) => c.trim());
      continue;
    }

    const numbered = /^\|\s*(\d+)\s*\|/.exec(rowLocal);
    if (!numbered?.[1] || !columns || letterCurrent === "") continue;

    const cells = rowLocal
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((c) => c.trim());
    const value = (name: string): string => {
      const i = columns ? columns.indexOf(name) : -1;
      return i === -1 ? "" : (cells[i] ?? "");
    };
    const path = value("Path");
    const inBacktick = /`([^`]+)`/.exec(path);
    rows.push({
      numero: Number(numbered[1]),
      secao: letterCurrent,
      rota: inBacktick?.[1] ?? path,
      prio: value("Prio"),
      realtime: value("RT").startsWith("sim"),
    });
    countedInSection += 1;
  }
  closeSection();

  const intro = /Total (\d+) telas/.exec(markdown);
  if (!intro?.[1]) {
    throw new Error(
      'inventário: a abertura não declara "Total N telas". O parser mede por essa frase.',
    );
  }

  return {
    secoes: sections,
    linhas: rows,
    totais: {
      intro: Number(intro[1]),
      total: numberOfLabel(markdown, LABELS.total),
      p0: numberOfLabel(markdown, LABELS.p0),
      p1: numberOfLabel(markdown, LABELS.p1),
      p2: numberOfLabel(markdown, LABELS.p2),
      entregues: numberOfLabel(markdown, LABELS.entregues),
      realtime: numberOfLabel(markdown, LABELS.realtime),
      crossTenant: numberOfLabel(markdown, LABELS.crossTenant),
    },
    naoConstruido: listBetweenMarkers(markdown, MARKERS.naoConstruido),
    outroMecanismo: listBetweenMarkers(markdown, MARKERS.outroMecanismo),
    linhasDoArquivo: rowsOfFile.length,
  };
}


export function normalizarRota(route: string): string {
  return route.replace(/\[[^\]]*\]/g, "[]");
}


export function rotasNoDisco(
  root: string,
  read: (dir: string) => readonly { readonly nome: string; readonly diretorio: boolean }[],
  prefix = "",
): string[] {
  const routesLocal: string[] = [];
  for (const input of read(root)) {
    if (!input.diretorio) {
      if (input.nome === "page.tsx") routesLocal.push(prefix === "" ? "/" : prefix);
      continue;
    }


    if (input.nome.startsWith("_") || input.nome.startsWith("@")) continue;
    const segment = /^\(.*\)$/.test(input.nome) ? "" : `/${input.nome}`;
    routesLocal.push(...rotasNoDisco(`${root}/${input.nome}`, read, `${prefix}${segment}`));
  }
  return routesLocal;
}

export type Reconciliacao = {

  readonly fantasmas: readonly LinhaDoInventario[];

  readonly foraDoInventario: readonly string[];

  readonly curadas: readonly string[];

  readonly naoDeclarados: readonly LinhaDoInventario[];

  readonly inventadas: readonly string[];
};

export function reconciliar(
  inventory: Inventario,
  routesOfDisk: readonly string[],
): Reconciliacao {
  const disk = new Set(routesOfDisk.map(normalizarRota));
  const ofDoc = new Set(inventory.linhas.map((l) => normalizarRota(l.rota)));
  const declared = new Set(
    [...inventory.naoConstruido, ...inventory.outroMecanismo].map(normalizarRota),
  );

  const phantoms = inventory.linhas.filter((l) => !disk.has(normalizarRota(l.rota)));

  return {
    fantasmas: phantoms,
    foraDoInventario: routesOfDisk.filter((r) => !ofDoc.has(normalizarRota(r))).sort(),
    curadas: inventory.naoConstruido.filter((r) => disk.has(normalizarRota(r))).sort(),
    naoDeclarados: phantoms.filter((l) => !declared.has(normalizarRota(l.rota))),
    inventadas: [...inventory.naoConstruido, ...inventory.outroMecanismo]
      .filter((r) => !ofDoc.has(normalizarRota(r)))
      .sort(),
  };
}


export function conferirVacuidade(
  inventoryLocal: Inventario,
  routesOfDiskLocal: readonly string[],
): void {
  const issues: string[] = [];
  if (inventoryLocal.linhas.length < 80) {
    issues.push(`só ${inventoryLocal.linhas.length} linhas numeradas lidas do doc (esperado ≥80)`);
  }
  if (inventoryLocal.secoes.length < 10) {
    issues.push(`só ${inventoryLocal.secoes.length} seções lidas (esperado ≥10)`);
  }
  if (routesOfDiskLocal.length < 20) {
    issues.push(`só ${routesOfDiskLocal.length} páginas achadas no disco (esperado ≥20)`);
  }
  if (inventoryLocal.naoConstruido.length === 0) {
    issues.push("a lista de não-construído veio vazia — a catraca não vigiaria nada");
  }
  if (inventoryLocal.outroMecanismo.length === 0) {
    issues.push("a lista de outro-mecanismo veio vazia");
  }
  if (issues.length > 0) {
    throw new Error(
      `inventário de telas: o instrumento não mediu nada.\n  - ${issues.join("\n  - ")}`,
    );
  }
}
