import { PLAN_LIMITS } from "@/lib/tarefas/limites-do-plano";

export function stepDueDatePhrase(t: (text: string) => string, step: number): string {
  return t("The due date of step {p} must be a whole number of days, from 0 to {n}.")
    .replace("{p}", String(step))
    .replace("{n}", String(PLAN_LIMITS.venceEmDias));
}

export function explainPlanRejection(
  details: Record<string, unknown> | undefined,
  t: (textLocal: string) => string,
): string | null {
  for (const path of Object.keys(details ?? {})) {
    if (path === "raiz") {
      return t("An organization can have at most {n} plans.").replace(
        "{n}",
        String(PLAN_LIMITS.planos),
      );
    }

    const [, field, index, fieldOfStep] = path.split(".");
    if (field === "nome") {
      return t("The plan name can have up to {n} characters.").replace(
        "{n}",
        String(PLAN_LIMITS.nome),
      );
    }
    if (field === "descricao") {
      return t("The plan description can have up to {n} characters.").replace(
        "{n}",
        String(PLAN_LIMITS.descricao),
      );
    }
    if (field !== "passos") continue;
    if (index === undefined) {
      return t("The plan can have at most {n} steps.").replace(
        "{n}",
        String(PLAN_LIMITS.passos),
      );
    }

    const stepLocal = Number(index) + 1;
    if (fieldOfStep === "titulo") {
      return t("The title of step {p} can have up to {n} characters.")
        .replace("{p}", String(stepLocal))
        .replace("{n}", String(PLAN_LIMITS.tituloDoPasso));
    }
    if (fieldOfStep === "descricao") {
      return t("The description of step {p} can have up to {n} characters.")
        .replace("{p}", String(stepLocal))
        .replace("{n}", String(PLAN_LIMITS.descricaoDoPasso));
    }
    if (fieldOfStep === "vence_em_dias") return stepDueDatePhrase(t, stepLocal);
  }
  return null;
}
