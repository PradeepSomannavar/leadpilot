import { RECURSOS, RECURSOS_DO_PLANO, type RecursoDoPlano } from "./vocabulario";

export type ColunaDeRecurso = (typeof RECURSOS)[RecursoDoPlano]["coluna"];

export type RecursosDoPlano = { readonly [R in RecursoDoPlano]: number | null };

export interface PlanoDeclarado {
  readonly id: string;
  readonly nome: string;
  readonly recursos: RecursosDoPlano;
}

export class RecursoForaDoVocabulario extends Error {
  constructor(readonly valor: unknown) {
    super(`recurso_do_plano_invalido:${String(valor)}`);
    this.name = "RecursoForaDoVocabulario";
  }
}

export function ehRecursoDoPlano(valueLocal2: unknown): valueLocal2 is RecursoDoPlano {
  return typeof valueLocal2 === "string" && Object.hasOwn(RECURSOS, valueLocal2);
}

export function recursoDoPlanoOuErro(valueLocal3: unknown): RecursoDoPlano {
  if (!ehRecursoDoPlano(valueLocal3)) throw new RecursoForaDoVocabulario(valueLocal3);
  return valueLocal3;
}

export function limiteDoPlano(plan: PlanoDeclarado, feature: RecursoDoPlano): number | null {
  return plan.recursos[recursoDoPlanoOuErro(feature)];
}

export function recursosDoPlano(planLocal: PlanoDeclarado): RecursosDoPlano {
  const features = {} as Record<RecursoDoPlano, number | null>;
  for (const featureLocal of RECURSOS_DO_PLANO) features[featureLocal] = limiteDoPlano(planLocal, featureLocal);
  return features;
}

export function limitesDaTela(planLocal2: PlanoDeclarado): Record<ColunaDeRecurso, number | null> {
  const limits = {} as Record<ColunaDeRecurso, number | null>;
  for (const featureLocal2 of RECURSOS_DO_PLANO) limits[RECURSOS[featureLocal2].coluna] = limiteDoPlano(planLocal2, featureLocal2);
  return limits;
}

export function declararPlano<L extends { readonly id: string; readonly nome: string }>(
  row: L,
): PlanoDeclarado {
  const raw = row as unknown as Record<string, unknown>;
  const featuresLocal = {} as Record<RecursoDoPlano, number | null>;
  for (const featureLocal3 of RECURSOS_DO_PLANO) {
    const { coluna: column, minimo: minimum } = RECURSOS[featureLocal3];
    if (!Object.hasOwn(raw, column)) {
      throw new Error(
        `plan ${row.id}: the row didn't bring the column ${column} (feature ${featureLocal3}) — a partial SELECT doesn't become 'no limit'`,
      );
    }
    const limit = raw[column];
    if (limit === null) {
      featuresLocal[featureLocal3] = null;
      continue;
    }
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < minimum) {
      throw new Error(
        `plan ${row.id}: ${column}=${JSON.stringify(limit)} isn't a valid cap for ${featureLocal3} (integer >= ${minimum}, or null)`,
      );
    }
    featuresLocal[featureLocal3] = limit;
  }
  return { id: row.id, nome: row.nome, recursos: featuresLocal };
}
