import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const VALIDADE_DA_INTENCAO_MS = 7 * 24 * 60 * 60 * 1_000;
const schema = z.object({
  versao: z.literal(1), usuario_id: z.string().uuid(), plano_id: z.string().uuid(),
  organization_id: z.string().uuid(), nonce: z.string().uuid(), emitida_em: z.number().int().nonnegative(),
  expira_em: z.number().int().positive(), assinatura: z.string().regex(/^[a-f0-9]{64}$/),
});
type Intent = z.infer<typeof schema>;
function subscribe(p: Omit<Intent, "assinatura">, secret: string): string {
  return createHmac("sha256", secret).update("cobranca-cadastro-v1\0").update(JSON.stringify([
    p.versao, p.usuario_id, p.organization_id, p.plano_id, p.nonce, p.emitida_em, p.expira_em,
  ])).digest("hex");
}

/** A auditoria aceita INSERT de tenants; somente este HMAC prova a origem. */
export function criarIntencaoDeContratacao(
  userId: string, planId: string, nowLocal = Date.now(), secretLocal = process.env.INTERNAL_SECRET,
): Intent | null {
  if (!secretLocal) return null;
  const p = { versao: 1 as const, usuario_id: userId, organization_id: randomUUID(), plano_id: planId, nonce: randomUUID(),
    emitida_em: nowLocal, expira_em: nowLocal + VALIDADE_DA_INTENCAO_MS };
  const checked = schema.safeParse({ ...p, assinatura: subscribe(p, secretLocal) });
  return checked.success ? checked.data : null;
}

export function verificarIntencaoDeContratacao(
  raw: unknown, userIdLocal: string, planIdLocal: string, nowLocal2 = Date.now(), secretLocal2 = process.env.INTERNAL_SECRET,
): Intent | null {
  if (!secretLocal2) return null;
  const checked = schema.safeParse(raw);
  if (!checked.success) return null;
  const p = checked.data;
  if (p.usuario_id !== userIdLocal || p.plano_id !== planIdLocal || p.emitida_em > nowLocal2 || p.expira_em < nowLocal2 ||
      p.expira_em !== p.emitida_em + VALIDADE_DA_INTENCAO_MS) return null;
  const expected = subscribe(p, secretLocal2);
  return timingSafeEqual(Buffer.from(p.assinatura, "hex"), Buffer.from(expected, "hex")) ? p : null;
}
