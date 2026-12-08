import { RESOURCES, PLAN_RESOURCES, type PlanResource } from "./vocabulario";

export type ResourceColumn = (typeof RESOURCES)[PlanResource]["coluna"];

export type PlanResources = { readonly [R in PlanResource]: number | null };

export interface DeclaredPlan {
  readonly id: string;
  readonly nome: string;
  readonly recursos: PlanResources;
}

export class ResourceOutsideVocabulary extends Error {
  constructor(readonly valor: unknown) {
    super(`recurso_do_plano_invalido:${String(valor)}`);
    this.name = "RecursoForaDoVocabulario";
  }
}

export function isPlanResource(valueLocal2: unknown): valueLocal2 is PlanResource {
  return typeof valueLocal2 === "string" && Object.hasOwn(RESOURCES, valueLocal2);
}

export function planResourceOrError(valueLocal3: unknown): PlanResource {
  if (!isPlanResource(valueLocal3)) throw new ResourceOutsideVocabulary(valueLocal3);
  return valueLocal3;
}

export function planLimit(plan: DeclaredPlan, feature: PlanResource): number | null {
  return plan.recursos[planResourceOrError(feature)];
}

export function planResources(planLocal: DeclaredPlan): PlanResources {
  const features = {} as Record<PlanResource, number | null>;
  for (const featureLocal of PLAN_RESOURCES) features[featureLocal] = planLimit(planLocal, featureLocal);
  return features;
}

export function viewLimits(planLocal2: DeclaredPlan): Record<ResourceColumn, number | null> {
  const limits = {} as Record<ResourceColumn, number | null>;
  for (const featureLocal2 of PLAN_RESOURCES) limits[RESOURCES[featureLocal2].coluna] = planLimit(planLocal2, featureLocal2);
  return limits;
}

export function declarePlan<L extends { readonly id: string; readonly nome: string }>(
  row: L,
): DeclaredPlan {
  const raw = row as unknown as Record<string, unknown>;
  const featuresLocal = {} as Record<PlanResource, number | null>;
  for (const featureLocal3 of PLAN_RESOURCES) {
    const { coluna: column, minimo: minimum } = RESOURCES[featureLocal3];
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
