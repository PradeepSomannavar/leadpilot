
import { CLINIC_TEMPLATES } from "./clinica";
import type { FollowupTemplate, TemplateNiche } from "./tipos";

export type { FollowupTemplate, TemplateNiche, TemplateInput } from "./tipos";
export { templateTouches, templateHorizonMs, TEMPLATE_NICHES } from "./tipos";

export const FOLLOWUP_TEMPLATES: readonly FollowupTemplate[] = [...CLINIC_TEMPLATES];

/** `undefined` — e não um erro — para a rota devolver 404 com a sua própria mensagem. */
export function templateById(id: string): FollowupTemplate | undefined {
  return FOLLOWUP_TEMPLATES.find((m) => m.id === id);
}

export function nicheTemplates(niche: TemplateNiche): FollowupTemplate[] {
  return FOLLOWUP_TEMPLATES.filter((m) => m.nicho === niche);
}
