import { LIMITES_DO_PLANO } from "@/lib/tarefas/limites-do-plano";

export function frasePrazoDoPasso(t: (text: string) => string, step: number): string {
  return t("The due date of step {p} must be a whole number of days, from 0 to {n}.")
    .replace("{p}", String(step))
    .replace("{n}", String(LIMITES_DO_PLANO.venceEmDias));
}

export function explicarRecusaDoPlano(
  details: Record<string, unknown> | undefined,
  t: (textLocal: string) => string,
): string | null {
  for (const path of Object.keys(details ?? {})) {
    if (path === "raiz") {
      return t("An organization can have at most {n} plans.").replace(
        "{n}",
        String(LIMITES_DO_PLANO.planos),
      );
    }

    const [, field, index, fieldOfStep] = path.split(".");
    if (field === "nome") {
      return t("The plan name can have up to {n} characters.").replace(
        "{n}",
        String(LIMITES_DO_PLANO.nome),
      );
    }
    if (field === "descricao") {
      return t("The plan description can have up to {n} characters.").replace(
        "{n}",
        String(LIMITES_DO_PLANO.descricao),
      );
    }
    if (field !== "passos") continue;
    if (index === undefined) {
      return t("The plan can have at most {n} steps.").replace(
        "{n}",
        String(LIMITES_DO_PLANO.passos),
      );
    }

    const stepLocal = Number(index) + 1;
    if (fieldOfStep === "titulo") {
      return t("The title of step {p} can have up to {n} characters.")
        .replace("{p}", String(stepLocal))
        .replace("{n}", String(LIMITES_DO_PLANO.tituloDoPasso));
    }
    if (fieldOfStep === "descricao") {
      return t("The description of step {p} can have up to {n} characters.")
        .replace("{p}", String(stepLocal))
        .replace("{n}", String(LIMITES_DO_PLANO.descricaoDoPasso));
    }
    if (fieldOfStep === "vence_em_dias") return frasePrazoDoPasso(t, stepLocal);
  }
  return null;
}
