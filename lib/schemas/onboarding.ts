/**
 * EPIC-02 Tenant Onboarding — Zod schemas for the wizard's Server Actions and
 * the persistent `organizations.onboarding_state jsonb` blob.
 */
import { z } from "zod";

export const welcomeSchema = z.object({
  display_name: z.string().min(2).max(120),
  /**
   * O que o negócio faz, na palavra do dono ("clínica odontológica", "vendo
   * roupa fitness pelo WhatsApp").
   */
  o_que_faz: z.string().max(280).optional(),
  timezone: z.string().min(1).default("America/Sao_Paulo"),
  accepted_terms_at: z.string().datetime().optional(),
});
export type WelcomeInput = z.infer<typeof welcomeSchema>;

export const PROMPT_TEMPLATES = [
  "ecommerce_friendly",
  "ecommerce_professional",
  "support_minimal",
] as const;
export type PromptTemplate = (typeof PROMPT_TEMPLATES)[number];

export const aiAgentDefaultSchema = z.object({
  name: z.string().min(2).max(80).default("AI agent"),
  prompt_template: z.enum(PROMPT_TEMPLATES).default("ecommerce_friendly"),
  /**
   * As regras da casa — o que vale para QUALQUER agente desta organização
   * (horário, o que nunca prometer, como chamar o cliente).
   */
  regras_da_casa: z.string().max(20000).optional(),
});
export type AiAgentDefaultInput = z.infer<typeof aiAgentDefaultSchema>;

export const onboardingStepSchema = z.enum([
  "welcome",
  "whatsapp",
  "nuvemshop",
  "ai",
  "funil",
  "team",
  "done",
]);
export type OnboardingStep = z.infer<typeof onboardingStepSchema>;

export const onboardingStateSchema = z.object({
  welcome: z
    .object({
      accepted_at: z.string(),
      timezone: z.string(),
      display_name: z.string(),
      /** O ramo, na palavra do dono. Alimenta o prompt e o quadro de clientes. */
      o_que_faz: z.string().optional(),
    })
    .optional(),
  whatsapp: z
    .object({
      session_id: z.string().optional(),
      session_name: z.string().optional(),
      status: z.string(),
      skipped: z.boolean().optional(),
    })
    .optional(),
  nuvemshop: z
    .object({
      connected_at: z.string().optional(),
      store_id: z.string().optional(),
      skipped: z.boolean().optional(),
    })
    .optional(),
  ai: z
    .object({
      agent_id: z.string(),
      prompt_template: z.string(),
      skipped: z.boolean().optional(),
    })
    .optional(),
  /** O passo de ver o funcionário responder. `visto` é o que importa: */
  teste: z
    .object({
      respondeu: z.boolean().optional(),
      skipped: z.boolean().optional(),
    })
    .optional(),
  /**
   * O quadro de clientes. `origem` registra se as colunas vieram da sugestão da
   * IA ou de um dos quadros prontos — é o que permite saber, depois, se a chave …
   */
  funil: z
    .object({
      pipeline_id: z.string().optional(),
      origem: z.enum(["ia", "pacote"]).optional(),
      etapas: z.number().optional(),
      skipped: z.boolean().optional(),
    })
    .optional(),
  team: z
    .object({
      invites_sent: z.number(),
      skipped: z.boolean().optional(),
    })
    .optional(),
});
export type OnboardingState = z.infer<typeof onboardingStateSchema>;

export const inviteOnboardingSchema = z.object({
  invitations: z
    .array(
      z.object({
        email: z.string().email(),
        role: z.enum(["viewer", "agent", "manager", "admin"]),
      }),
    )
    .min(1)
    .max(20),
});
export type InviteOnboardingInput = z.infer<typeof inviteOnboardingSchema>;
