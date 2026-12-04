import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export const JANELA_DAS_ENTREGAS_EM_DIAS = 7;

export interface AssinaturaDasEntregas {
  readonly assinadas: boolean | null;
  readonly ultimaAssinadaEm: string | null;
  readonly ultimaSemAssinaturaEm: string | null;
}

export function responderAssinatura(instants: {
  primeiraAssinadaEm: string | null;
  ultimaAssinadaEm: string | null;
  ultimaSemAssinaturaEm: string | null;
}): AssinaturaDasEntregas {
  const { primeiraAssinadaEm: firstSignedIn, ultimaAssinadaEm: lastSignedIn, ultimaSemAssinaturaEm: lastWithoutSubscriptionIn } = instants;
  let signedItems: boolean | null;
  if (!lastSignedIn || !firstSignedIn) signedItems = lastWithoutSubscriptionIn ? false : null;
  else
    signedItems =
      !lastWithoutSubscriptionIn || Date.parse(lastWithoutSubscriptionIn) < Date.parse(firstSignedIn);
  return { assinadas: signedItems, ultimaAssinadaEm: lastSignedIn, ultimaSemAssinaturaEm: lastWithoutSubscriptionIn };
}

export async function lerAssinaturaDasEntregas(
  admin: SupabaseClient,
  now: Date = new Date(),
): Promise<AssinaturaDasEntregas | null> {
  const since = new Date(now.getTime() - JANELA_DAS_ENTREGAS_EM_DIAS * 86_400_000).toISOString();
  const instant = (signed: boolean, moreRecent: boolean) =>
    admin
      .from("webhook_events_log")
      .select("received_at")
      .eq("provider", "waha")
      .eq("valid_signature", signed)
      .gte("received_at", since)
      .is("archived_at", null)
      .order("received_at", { ascending: !moreRecent })
      .limit(1)
      .maybeSingle();

  try {
    const [first, last, withoutSubscription] = await Promise.all([
      instant(true, false),
      instant(true, true),
      instant(false, true),
    ]);
    const errorLocal = first.error ?? last.error ?? withoutSubscription.error;
    if (errorLocal) {
      logger.warn("assinatura das entregas do canal: leitura recusada — a tela não opina", {
        erro: errorLocal.message,
      });
      return null;
    }
    const inLocal = (r: { data: unknown }) =>
      ((r.data as { received_at?: string } | null)?.received_at ?? null);
    return responderAssinatura({
      primeiraAssinadaEm: inLocal(first),
      ultimaAssinadaEm: inLocal(last),
      ultimaSemAssinaturaEm: inLocal(withoutSubscription),
    });
  } catch (e) {
    logger.warn("assinatura das entregas do canal: leitura falhou — a tela não opina", {
      erro: e instanceof Error ? e.message : String(e),
    });
    return null;
  }
}
