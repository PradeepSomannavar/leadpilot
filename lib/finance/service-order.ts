
import { z } from "zod";


export interface CommissionRule {
  attendant_user_id: string | null;
  event_type_id: string | null;
  percent: number;
}


export function commissionPercentage(
  rules: readonly CommissionRule[],
  target: { attendantUserId: string | null; eventTypeId: string | null },
): number {
  const { attendantUserId, eventTypeId } = target;

  const largest = (candidates: readonly CommissionRule[]): number | null =>
    candidates.length === 0 ? null : Math.max(...candidates.map((r) => Number(r.percent)));

  if (attendantUserId && eventTypeId) {
    const exact = largest(
      rules.filter(
        (r) => r.attendant_user_id === attendantUserId && r.event_type_id === eventTypeId,
      ),
    );
    if (exact !== null) return exact;
  }

  if (attendantUserId) {
    const byPerson = largest(
      rules.filter((r) => r.attendant_user_id === attendantUserId && r.event_type_id === null),
    );
    if (byPerson !== null) return byPerson;
  }

  if (eventTypeId) {
    const byService = largest(
      rules.filter((r) => r.event_type_id === eventTypeId && r.attendant_user_id === null),
    );
    if (byService !== null) return byService;
  }

  return 0;
}


export function totalDoItem(input: {
  quantidade: number;
  precoUnitarioCents: number;
  descontoCents: number;
}): number {
  return Math.max(input.quantidade * input.precoUnitarioCents - input.descontoCents, 0);
}

export const itemSchema = z.object({
  event_type_id: z.string().uuid().nullish(),
  description: z.string().min(1).max(200),
  attendant_user_id: z.string().uuid().nullish(),
  quantity: z.number().int().min(1).max(999).default(1),
  unit_price_cents: z.number().int().min(0).max(100_000_000),
  discount_cents: z.number().int().min(0).max(100_000_000).default(0),
});

export const openOrderTicketSchema = z.object({
  contact_id: z.string().uuid().nullish(),

  appointment_id: z.string().uuid().nullish(),
  notes: z.string().max(2000).nullish(),
});

export const updateOrderTicketSchema = z.object({
  discount_cents: z.number().int().min(0).max(100_000_000).optional(),
  notes: z.string().max(2000).nullish().optional(),

  cancel: z.literal(true).optional(),
});

export const finalizeSchema = z.object({
  payment_method_id: z.string().uuid(),
  loyalty_points: z.number().int().min(0).max(10_000).default(0),
});

export const reverseSchema = z.object({
  reason: z.string().min(3).max(500),
});
