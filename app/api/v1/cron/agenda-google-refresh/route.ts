/** GET/POST /api/v1/cron/agenda-google-refresh — o anti-morte da agenda conectada. */

import { NextResponse, type NextRequest } from "next/server";
import { apenasDeMembrosAtivos } from "@/lib/agenda/google/membros";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret, encryptWebhookSecret } from "@/lib/webhooks/secrets";
import { configuracaoDoGoogle } from "@/lib/agenda/google/config";
import { classificarErroDoGoogle, estadoDaConexaoApos } from "@/lib/agenda/google/erros";
import { fundirTokens, precisaRenovar, type TokenDoGoogle } from "@/lib/agenda/google/oauth";
import { renovarToken } from "@/lib/agenda/google/token";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { comIdDaRequisicao } from "@/lib/api/wrappers";

export const dynamic = "force-dynamic";

/** How far ahead of expiry the run already renews. One run of slack. */
export const JANELA_DE_RENOVACAO_MS = 15 * 60 * 1000;

/** Cap per run: renewing a thousand calendars in one tick would blow the Google quota. */
export const TETO_POR_RODADA = 50;

export interface ResumoDaRodada {
  examinadas: number;
  renovadas: number;
  reautenticar: number;
  falhas: number;
  semAppOAuth: boolean;
}

interface LinhaDeConexao {
  id: string;
  organization_id: string;
  user_id: string;
  account_email: string;
  status: string;
  token_expires_at: string | null;
  oauth_access_token_encrypted: string | null;
  oauth_refresh_token_encrypted: string | null;
  scopes: string[] | null;
}

export async function renovarAgendasDoGoogle(
  admin: ReturnType<typeof createAdminClient>,
  opcoes: { agora: Date },
): Promise<ResumoDaRodada> {
  const resumo: ResumoDaRodada = {
    examinadas: 0,
    renovadas: 0,
    reautenticar: 0,
    falhas: 0,
    semAppOAuth: false,
  };

  const app = await configuracaoDoGoogle();
  if (!app) {
    // An installation without an OAuth app has no connection to renew. It isn't a failure, and it
    // doesn't audit — it's the state of someone who never connected Google.
    resumo.semAppOAuth = true;
    return resumo;
  }

  const limite = new Date(opcoes.agora.getTime() + JANELA_DE_RENOVACAO_MS).toISOString();
  const { data, error } = await admin
    .from("calendar_connections")
    .select(
      "id, organization_id, user_id, account_email, status, token_expires_at, oauth_access_token_encrypted, oauth_refresh_token_encrypted, scopes",
    )
    .in("status", ["healthy", "rate_limited"])
    .not("token_expires_at", "is", null)
    .lte("token_expires_at", limite)
    .order("token_expires_at", { ascending: true })
    .limit(TETO_POR_RODADA);

  if (error || !data) return resumo;
  // The calendar of whoever LEFT the organization stops being read. The Google token
  // stays valid — it knows nothing about HR — so the cutoff is here.
  const linhas = await apenasDeMembrosAtivos(admin, data as unknown as LinhaDeConexao[]);

  for (const linha of linhas) {
    resumo.examinadas += 1;

    // The scan already filtered by the database, but the "is it time" rule is a single one
    // — the same one the usage path applies. Two rules would diverge in silence.
    if (!precisaRenovar(linha.token_expires_at, opcoes.agora, JANELA_DE_RENOVACAO_MS)) continue;

    if (!linha.oauth_refresh_token_encrypted) {
      // A connection without a refresh key doesn't recover on its own. Since the
      // callback route it is no longer born this way; old rows may exist.
      await marcarConexao(admin, linha, "token_expired", "no stored refresh key");
      resumo.reautenticar += 1;
      continue;
    }

    const refresh = await decryptWebhookSecret(admin, linha.oauth_refresh_token_encrypted);
    if (!refresh) {
      // A decryption that fails means the installation's cipher key is missing or was changed.
      // It doesn't demote the connection:
      resumo.falhas += 1;
      continue;
    }

    const leitura = await renovarToken(app, refresh, { agora: opcoes.agora });
    if (!leitura.ok) {
      // The status goes along (#2393): without it, a 400 refusal from Google became
      // "no response" on the screen and `transitorio` in the classification.
      const classificacao = classificarErroDoGoogle(
        { error: leitura.detalhe, status: leitura.status },
        "token",
      );
      const novoEstado = estadoDaConexaoApos(classificacao.desfecho);
      if (novoEstado && novoEstado !== "healthy") {
        await marcarConexao(admin, linha, novoEstado, classificacao.mensagem);
        if (novoEstado === "token_expired") resumo.reautenticar += 1;
        else resumo.falhas += 1;
      } else {
        resumo.falhas += 1;
      }
      continue;
    }

    // ⚠️ THE MERGE IS MANDATORY. The renewal response comes without `refresh_token`;
    // writing what arrived would erase the key that was just renewed.
    const anterior: TokenDoGoogle = {
      access_token: "",
      refresh_token: refresh,
      scope: linha.scopes ?? [],
      token_type: "Bearer",
      expira_em: linha.token_expires_at ?? opcoes.agora.toISOString(),
    };
    const fundido = fundirTokens(anterior, leitura.token);

    const accessCifrado = await encryptWebhookSecret(admin, fundido.access_token);
    if (!accessCifrado) {
      resumo.falhas += 1;
      continue;
    }

    const { error: erroAoGravar } = await admin
      .from("calendar_connections")
      .update({
        oauth_access_token_encrypted: accessCifrado,
        token_expires_at: fundido.expira_em,
        status: "healthy",
        last_sync_error: null,
      })
      .eq("id", linha.id);

    if (erroAoGravar) resumo.falhas += 1;
    else resumo.renovadas += 1;
  }

  // It only audits a run that did something. An empty run isn't a mutation.
  if (resumo.renovadas > 0 || resumo.reautenticar > 0 || resumo.falhas > 0) {
    await audit({
      action: "agenda.google.renovacao_executada",
      metadata: {
        examinadas: resumo.examinadas,
        renovadas: resumo.renovadas,
        reautenticar: resumo.reautenticar,
        falhas: resumo.falhas,
      },
    });
  }

  return resumo;
}

async function marcarConexao(
  admin: ReturnType<typeof createAdminClient>,
  linha: LinhaDeConexao,
  situacao: string,
  motivo: string,
): Promise<void> {
  await admin
    .from("calendar_connections")
    .update({ status: situacao, last_sync_error: motivo })
    .eq("id", linha.id);
}

async function executar(req: NextRequest): Promise<Response> {
  if (!autorizaCron(req)) {
    return comIdDaRequisicao(NextResponse.json({ error: { code: "unauthenticated", message: "invalid cron secret" } }, { status: 401 }), req);
  }
  const resumo = await renovarAgendasDoGoogle(createAdminClient(), { agora: new Date() });
  return comIdDaRequisicao(NextResponse.json({ data: resumo }), req);
}

export async function GET(req: NextRequest): Promise<Response> {
  return executar(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return executar(req);
}
