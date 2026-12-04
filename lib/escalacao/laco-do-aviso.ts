


export interface CasoParaOLaco {
  caseId: string;

  abertoEm: string;

  avisoSaiuEm: string | null;

  primeiraAcaoHumanaEm: string | null;
}

export interface GrupoDoLaco {

  casos: number;

  respondidos: number;

  medianaMinutos: number | null;
}

export interface LacoDoAviso {
  comAviso: GrupoDoLaco;
  semAviso: GrupoDoLaco;

  medianaAteOAvisoMinutos: number | null;
}


function medianInMinutes(intervalsMs: number[]): number | null {
  if (intervalsMs.length === 0) return null;
  const ordered = [...intervalsMs].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  const ms =
    ordered.length % 2 === 1 ? ordered[middle]! : (ordered[middle - 1]! + ordered[middle]!) / 2;
  return Math.round(ms / 60_000);
}


function interval(of: string | null, until: string | null): number | null {
  if (!of || !until) return null;
  const a = Date.parse(of);
  const b = Date.parse(until);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return b - a;
}

export function medirLacoDoAviso(cases: CasoParaOLaco[]): LacoDoAviso {
  const waitWithNotice: number[] = [];
  const waitWithoutNotice: number[] = [];
  const untilONotice: number[] = [];
  let withNotice = 0;
  let withoutNotice = 0;

  for (const caseValue of cases) {
    const notified = caseValue.avisoSaiuEm !== null;
    if (notified) withNotice += 1;
    else withoutNotice += 1;

    const wait = interval(caseValue.abertoEm, caseValue.primeiraAcaoHumanaEm);
    if (wait !== null) (notified ? waitWithNotice : waitWithoutNotice).push(wait);

    const latency = interval(caseValue.abertoEm, caseValue.avisoSaiuEm);
    if (latency !== null) untilONotice.push(latency);
  }

  return {
    comAviso: {
      casos: withNotice,
      respondidos: waitWithNotice.length,
      medianaMinutos: medianInMinutes(waitWithNotice),
    },
    semAviso: {
      casos: withoutNotice,
      respondidos: waitWithoutNotice.length,
      medianaMinutos: medianInMinutes(waitWithoutNotice),
    },
    medianaAteOAvisoMinutos: medianInMinutes(untilONotice),
  };
}
