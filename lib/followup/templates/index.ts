
import { CLINIC_TEMPLATES } from "./clinic";
import type { FollowupTemplate, TemplateNiche } from "./types";

export type { FollowupTemplate, TemplateNiche, TemplateInput } from "./types";
export { templateTouches, templateHorizonMs, TEMPLATE_NICHES } from "./types";

export const FOLLOWUP_TEMPLATES: readonly FollowupTemplate[] = [...CLINIC_TEMPLATES];

/** `undefined` — e não um erro — para a rota devolver 404 com a sua própria mensagem. */
export function templateById(id: string): FollowupTemplate | undefined {
  return FOLLOWUP_TEMPLATES.find((m) => m.id === id);
}

export function nicheTemplates(niche: TemplateNiche): FollowupTemplate[] {
  return FOLLOWUP_TEMPLATES.filter((m) => m.nicho === niche);
}
