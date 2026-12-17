
import type { OnboardingState } from "@/lib/schemas/onboarding";

export interface OnboardingStep {

  segmento: string;

  rotulo: string;

  existe: (ctx: StepContext) => boolean;

  cumprido: (state: OnboardingState) => boolean;

  pulado: (state: OnboardingState) => boolean;
}

export interface StepContext {

  lojaLigada: boolean;
}


function booked(value: unknown): boolean {
  return Boolean(value);
}

function wasSkipped(value: { skipped?: boolean } | undefined): boolean {
  return Boolean(value?.skipped);
}

export const STEPS: readonly OnboardingStep[] = [
  {
    segmento: "welcome",
    rotulo: "Your business",
    existe: () => true,
    cumprido: (s) => booked(s.welcome),
    pulado: () => false,
  },
  {
    segmento: "connect-whatsapp",
    // O telefone é a primeira peça concreta do funcionário, e é o passo que

    rotulo: "Its phone number",
    existe: () => true,
    cumprido: (s) => booked(s.whatsapp),
    pulado: (s) => wasSkipped(s.whatsapp),
  },
  {
    segmento: "connect-nuvemshop",
    rotulo: "Your store",
    existe: (ctx) => ctx.lojaLigada,
    cumprido: (s) => booked(s.nuvemshop),
    pulado: (s) => wasSkipped(s.nuvemshop),
  },
  {
    segmento: "setup-ai",
    rotulo: "Train",
    existe: () => true,
    cumprido: (s) => booked(s.ai),
    pulado: (s) => wasSkipped(s.ai),
  },
  {
    segmento: "funil",


    rotulo: "Where it organizes",
    existe: () => true,
    cumprido: (s) => booked(s.funil),
    pulado: (s) => wasSkipped(s.funil),
  },
  {
    segmento: "testar",
    // O wizard terminava entregando a pessoa num inbox vazio.
    rotulo: "Watch it work",
    existe: () => true,
    cumprido: (s) => booked(s.teste),
    pulado: (s) => wasSkipped(s.teste),
  },
  {
    segmento: "invite-team",
    rotulo: "Who works with it",
    existe: () => true,
    cumprido: (s) => booked(s.team),
    pulado: (s) => wasSkipped(s.team),
  },
] as const;


export function visibleSteps(ctx: StepContext): OnboardingStep[] {
  return STEPS.filter((p) => p.existe(ctx));
}


export function nextStep(
  state: OnboardingState,
  ctx: StepContext,
): OnboardingStep | null {
  return visibleSteps(ctx).find((p) => !p.cumprido(state)) ?? null;
}

export interface SummaryItem {
  segmento: string;
  rotulo: string;
  feito: boolean;
  pulado: boolean;
}


export function onboardingSummary(
  state: OnboardingState,
  ctx: StepContext,
): SummaryItem[] {
  return visibleSteps(ctx).map((p) => ({
    segmento: p.segmento,
    rotulo: p.rotulo,
    feito: p.cumprido(state) && !p.pulado(state),
    pulado: p.pulado(state),
  }));
}
