/** As regras da comanda que NÃO moram no banco. */
import { z } from "zod";

/** Uma linha de `commission_rules`, como a rota a lê. */
export interface RegraDeComissao {
  attendant_user_id: string | null;
  event_type_id: string | null;
  percent: number;
}

/** O percentual que vale para este item, pela precedência combinada. */
export function percentualDaComissao(
  regras: readonly RegraDeComissao[],
  alvo: { attendantUserId: string | null; eventTypeId: string | null },
): number {
  const { attendantUserId, eventTypeId } = alvo;

  const maior = (candidatas: readonly RegraDeComissao[]): number | null =>
    candidatas.length === 0 ? null : Math.max(...candidatas.map((r) => Number(r.percent)));

  if (attendantUserId && eventTypeId) {
    const exatas = maior(
      regras.filter(
        (r) => r.attendant_user_id === attendantUserId && r.event_type_id === eventTypeId,
      ),
    );
    if (exatas !== null) return exatas;
  }

  if (attendantUserId) {
    const porPessoa = maior(
      regras.filter((r) => r.attendant_user_id === attendantUserId && r.event_type_id === null),
    );
    if (porPessoa !== null) return porPessoa;
  }

  if (eventTypeId) {
    const porServico = maior(
      regras.filter((r) => r.event_type_id === eventTypeId && r.attendant_user_id === null),
    );
    if (porServico !== null) return porServico;
  }

  return 0;
}

/** Quanto vale a linha. */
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

export const abrirComandaSchema = z.object({
  contact_id: z.string().uuid().nullish(),
  /** A comanda que nasce de um agendamento. */
  appointment_id: z.string().uuid().nullish(),
  notes: z.string().max(2000).nullish(),
});

export const alterarComandaSchema = z.object({
  discount_cents: z.number().int().min(0).max(100_000_000).optional(),
  notes: z.string().max(2000).nullish().optional(),
  /** Cancelar é mudança de STATUS, nunca delete: comanda é história. */
  cancel: z.literal(true).optional(),
});

export const finalizarSchema = z.object({
  payment_method_id: z.string().uuid(),
  loyalty_points: z.number().int().min(0).max(10_000).default(0),
});

export const estornarSchema = z.object({
  reason: z.string().min(3).max(500),
});
