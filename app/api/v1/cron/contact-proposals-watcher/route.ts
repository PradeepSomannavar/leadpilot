/** Cron — fecha as propostas que ninguém decidiu (spec 17 §4b). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { vencePropostasDeDado } from "@/lib/contacts/proposta-de-dado";
import { vencePropostasDeCampo } from "@/lib/leads/proposta-de-campos-por-documento";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizaCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** Teto por invocação — a próxima passada pega o resto. */
const ORG_LIMIT = 50;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const agora = new Date();

  // Só quem TEM proposta vencida. Varrer todas as organizações a cada hora para
  // não achar nada é custo sem informação.
  const { data: rows, error } = await admin
    .from("contact_field_proposals")
    .select("organization_id")
    .eq("status", "pending")
    .lt("expires_at", agora.toISOString());

  if (error) {
    logger.error("[contact-proposals-watcher] query falhou", { error: error.message, requestId });
    return fail("internal_error", "Failed to list organizations.", 500, { requestId });
  }

  // ⏳ A fila do CARD (#3316) entra na MESMA varredura, e não numa rota nova.
  const { data: rowsDoCard, error: erroDoCard } = await admin
    .from("lead_field_proposals")
    .select("organization_id")
    .eq("status", "pending")
    .lt("expires_at", agora.toISOString());

  if (erroDoCard) {
    // Falha aqui NÃO derruba o vencimento das propostas de dado do contato (as
    // de cima já foram lidas):
    logger.error("[contact-proposals-watcher] query do card falhou", {
      error: erroDoCard.message,
      requestId,
    });
  }

  const orgs = [
    ...new Set([
      ...((rows ?? []) as Array<{ organization_id: string }>).map((r) => r.organization_id),
      ...((rowsDoCard ?? []) as Array<{ organization_id: string }>).map((r) => r.organization_id),
    ]),
  ].slice(0, ORG_LIMIT);

  let vencidas = 0;
  let itens = 0;
  let vencidasNoCard = 0;
  const comErro: string[] = [];

  for (const org of orgs) {
    try {
      const r = await vencePropostasDeDado(admin, org, agora);
      vencidas += r.vencidas;
      itens += r.itensDeCaixa;
    } catch (e) {
      // Uma org que falha NÃO derruba as outras: um tenant com dado estranho
      // congelaria o vencimento de todos, e o sintoma ("nada venceu") seria …
      comErro.push(org);
      logger.error("[contact-proposals-watcher] org falhou", {
        organizationId: org,
        error: e instanceof Error ? e.message : String(e),
        requestId,
      });
    }

    try {
      const r = await vencePropostasDeCampo(admin, org, agora);
      vencidasNoCard += r.vencidas;
    } catch (e) {
      comErro.push(org);
      logger.error("[contact-proposals-watcher] vencimento do card falhou", {
        organizationId: org,
        error: e instanceof Error ? e.message : String(e),
        requestId,
      });
    }
  }

  return ok(
    {
      organizations: orgs.length,
      proposals_expired: vencidas,
      inbox_items: itens,
      // Nome próprio, e não somado em `proposals_expired`: uma varredura que
      // vence 0 propostas de contato e 7 do card tem de poder dizer isso.
      lead_field_proposals_expired: vencidasNoCard,
      orgs_with_error: comErro.length,
    },
    { requestId },
  );
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
