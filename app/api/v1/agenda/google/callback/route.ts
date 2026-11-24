import { supportCallbackWriteAllowed } from "@/lib/impersonate/support";
/**
 * GET /api/v1/agenda/google/callback — the return from Google's consent.
 *
 * Checks the `state`, exchanges the code for tokens, finds out whose calendar it is,
 * encrypts and stores the connection. It's a BROWSER return: every outcome — including
 * every failure — goes back to `/app/agenda` with `?erro=<code>` or `?ok=1`, never
 * JSON. It's the same contract as the Nuvemshop callback, which is the house precedent.
 *
 * ─── Where this file DEPARTS from the Nuvemshop template, on purpose ──────
 *
 * The Nuvemshop callback calls `admin.rpc("fn_encrypt_oauth")` DIRECTLY, and on
 * error returns `?error=encrypt_failed`, which the screen translates by naming a
 * variable from an e-commerce product. Here the encryption goes through
 * `encryptWebhookSecret`, which returns `null` instead of propagating the Postgres
 * exception, and the `null` becomes a refusal in Portuguese that names no partner
 * at all. Copying the template literally would reproduce the defect that four other
 * routes have just stopped having.
 *
 * ─── THE ORDER OF THE STEPS IS CONTRACT, and each one has a reason ──────────────
 *
 * This list exists because none of these steps SEEMS to depend on order — and
 * whoever reorders by aesthetics undoes a property without getting any error.
 *
 * 1. `error` in the query BEFORE everything: whoever clicked "Cancel" on Google's
 *    screen comes back through here, and that isn't a failure — it's a person giving up. Treating it as
 *    an error would fill the log and scare whoever just changed their mind.
 * 2. `state` BEFORE `code`: without knowing whose return it is there's no org to
 *    audit, and auditing without an org is an orphan row.
 * 3. SESSION right after `state`, and before any effect: the signature
 *    proves the `state` is ours, it doesn't prove that whoever comes back is whoever asked for it. They're
 *    different doors, and this one opens with a single use.
 * 4. BURNING THE NONCE before exchanging the code, and this is the step whose order most
 *    looks indifferent. Burning AFTER would spend Google's `code` — which is
 *    single-use — before finding out the `state` was repeated, and whoever
 *    presented the legitimate one would get "code already used": an error that sends
 *    the diagnosis to Google instead of to us. It isn't just failing closed; it's
 *    failing in a way that whoever investigates lands in the RIGHT place.
 * 5. scope AFTER the exchange and BEFORE writing: Google's screen lets you uncheck
 *    scope by scope, and a connection stored as healthy without
 *    `calendar.events` would only fail on the first booking — far from here, with
 *    a message that blames the calendar.
 * 6. encryption BEFORE the upsert: storing the token in clear text for an instant is storing it
 *    in clear text.
 */

import { NextResponse, type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { PROVEDOR_GOOGLE } from "@/lib/agenda/tipos";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";
import { CAMINHO_DO_CALLBACK, configuracaoDoGoogle, origemLocalDosCabecalhos } from "@/lib/agenda/google/config";
import { verificarEstado } from "@/lib/agenda/google/estado";
import { NOME_DO_VINCULO, vinculoConfere } from "@/lib/agenda/google/vinculo";
import { cookieSecure } from "@/lib/supabase/cookie-secure";
import { escoposFaltando } from "@/lib/agenda/google/oauth";
import { trocarCodigoPorToken } from "@/lib/agenda/google/token";
import { contaDaAgendaPrimaria } from "@/lib/agenda/google/calendarios";
import { classificarErroDoGoogle } from "@/lib/agenda/google/erros";
import { env } from "@/lib/env";

import { comIdDaRequisicao } from "@/lib/api/wrappers";

export const dynamic = "force-dynamic";

/**
 * The return to the Calendar — through a BRIDGE PAGE, not a redirect.
 *
 * ⚠️ THIS USED TO BE A `NextResponse.redirect`, AND IT'S WHAT LOGGED THE PERSON OUT.
 *
 * The product owner's report on v1.9.0: "I click Connect Google, select
 * my account, and IT LOGS ME OUT OF MY ACCOUNT". The session was never touched — there's no
 * `signOut` anywhere in this route, and the session cookie lasts 400 days.
 *
 * What happened is the SECOND HOP: a 307 from here to `/app/agenda` still
 * belongs to the navigation chain started at `accounts.google.com`. The session
 * cookie is `SameSite=Strict` and doesn't travel with a cross-site initiator, so
 * `proxy.ts` saw no user and sent them to `/login`.
 *
 * MEASURED IN A BROWSER (`tests/e2e/agenda-google-volta-nao-desloga.spec.ts`), with
 * the user provably logged in one step earlier: they stopped at
 * `/login?next=%2Fapp%2Fagenda%3Ferro%3D...`. It was a deduction in the briefing; now it's
 * observation, in Chromium.
 *
 * The bridge works because it changes WHO STARTS the navigation: the HTML comes back with 200 on
 * our own origin, and the following `location.replace` is fired by a
 * document of ours. Same-site initiator ⇒ the Strict cookie travels.
 *
 * Why not the alternatives:
 *   - lowering the cookie to `lax`: `Strict` is what stops any third-party
 *     site from firing an AUTHENTICATED top-level GET navigation against the CRM.
 *     Swapping the whole product's surface to fix one screen;
 *   - an intermediate public route: breaks at the same point and charges a new entry in
 *     `PUBLIC_PATHS` — a new public surface for what the already-public route
 *     solves;
 *   - handling it in the proxy: it wouldn't be enough. `app/app/agenda/page.tsx` calls
 *     `requireAuth()`, which redirects on its own — it would be drilling two holes.
 *
 * The 14 exits inherit it for free, because they all pass through here.
 */
function voltar(query: string, req: NextRequest): NextResponse {
  const base = env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const destino = new URL(`/app/agenda?${query}`, base).toString();
  // Escaped even for a value coming from our own literals: the bridge is generic, and the
  // day someone passes something external through here shouldn't be the day
  // this turns into injection.
  const escaped = destino
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  const response = comIdDaRequisicao(
    new NextResponse(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><noscript><meta http-equiv="refresh" content="0;url=${escaped}"></noscript><title>Going back…</title></head><body><p>Going back to your calendar…</p><script>location.replace(${JSON.stringify(destino)})</script><noscript><p><a href="${escaped}">Continue</a></p></noscript></body></html>`,
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
    ),
    req,
  );
  // THE CLEANUP LIVES HERE, and not in each exit, because this route has fourteen of them
  // and one that forgot would leave a link alive until the TTL. Every return passes
  // through this function — success and error —, so the cookie dies with the flow.
  //
  // `Set-Cookie` works the same on a 200: the cleanup didn't depend on the redirect.
  response.cookies.set(NOME_DO_VINCULO, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: CAMINHO_DO_CALLBACK,
    maxAge: 0,
  });
  return response;
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const url = new URL(req.url);
  const recusa = url.searchParams.get("error");
  const code = url.searchParams.get("code");
  const stateBruto = url.searchParams.get("state");

  // 1. The person gave up. It isn't a failure: it's someone clicking "Cancel".
  if (recusa) return voltar("erro=conexao_cancelada", req);

  // 2. Who is coming back? Without this there's no org to audit.
  // ⚠️ UNDER `try`, and the reason changed with this route: it's now reachable without
  // a session (it's in `PUBLIC_PATHS`). `verificarEstado` THROWS when
  // `INTERNAL_SECRET` is too short, and a throw here would become a 500 with a stack in
  // the log, pullable by any anonymous caller in a loop. Failing closed with a message,
  // never an anonymous 500 — it's the same protection the OUTBOUND route already had.
  let state: ReturnType<typeof verificarEstado> = null;
  try {
    state = verificarEstado(stateBruto, { segredo: env.INTERNAL_SECRET, agora: new Date() });
  } catch {
    return voltar("erro=retorno_nao_verificavel", req);
  }
  if (!state) {
    // A single reason for invalid signature, expired deadline and strange format:
    // distinguishing them in the URL would hand an attacker the difference they need
    // to calibrate. The detail stays in the audit, which belongs to the server.
    await audit({
      action: "agenda.google.conexao_falhou",
      metadata: { reason: "state_invalido" },
    });
    return voltar("erro=retorno_nao_verificavel", req);
  }
  const { organizationId, userId } = state;

  // ⚠️ WHO CAME BACK IS WHO LEFT — and this check comes BEFORE burning the nonce.
  //
  // THE ORDER IS LOAD-BEARING. While the `proxy` blocked everyone, it made no difference:
  // no anonymous caller got here. Now that the route is public, burning the nonce
  // before checking the link would give whoever has a leaked `state` a button for
  // DENIAL OF SERVICE: they burn it, and the legitimate owner, coming back from Google
  // thirty seconds later, receives `state_reutilizado`. Whoever reorders this
  // reopens the door — and both branches fail with the SAME message, so the
  // error wouldn't show up in a test that only looks at the outcome.
  //
  // The check that used to be here was `loadAuthUser()` compared to the `state`'s
  // `userId`, and it ALWAYS FAILED: `loadAuthUser` reads the session cookie, which is
  // `sameSite: "strict"` and doesn't travel on the return from `accounts.google.com`. Measured
  // in production on v1.8.0: the Google connection never completed in any
  // installation. What it promised — and what the link delivers instead — is
  // written in `vinculo.ts`'s header, including the case that stays out.
  const vinculo = req.cookies.get(NOME_DO_VINCULO)?.value;
  if (!vinculoConfere(vinculo, state.nonce, env.INTERNAL_SECRET)) {
    // AUDIT ONLY HERE, after the link has failed for a `state` that at least
    // had a valid signature. Auditing before would give any anonymous caller an
    // unlimited write into `api_audit_log` — an append-only table, with a
    // five-year retention, on a VPS with a disk quota.
    await audit({
      action: "agenda.google.conexao_falhou",
      organizationId,
      metadata: { reason: "vinculo_ausente_ou_nao_confere", user_id: userId },
    });
    // A single destination: distinguishing "no link" from "someone else's link"
    // would tell an attacker whether the `state` they hold belongs to someone.
    return voltar("erro=retorno_nao_verificavel", req);
  }

  if (!code) {
    await audit({
      action: "agenda.google.conexao_falhou",
      organizationId,
      metadata: { reason: "sem_codigo", user_id: userId },
    });
    return voltar("erro=retorno_incompleto", req);
  }

  const app = await configuracaoDoGoogle(origemLocalDosCabecalhos(req.headers) ?? undefined);
  if (!app) return voltar("erro=google_nao_configurado", req);

  // ⚠️ BURNING THE NONCE — and it comes BEFORE exchanging the code, not after.
  //
  // The `state` is signed and has a ten-minute deadline; inside it, it was valid as many
  // times as it was presented. The table's primary key is the nonce itself
  // (migration 0190): the second attempt violates uniqueness, and that's how the
  // replay is refused.
  //
  // THE ORDER IS THE EASY PART TO LOSE. Burning AFTER the exchange would spend
  // Google's `code` — which is single-use — before finding out the `state`
  // was repeated, and whoever presented the legitimate one would get "code already used",
  // an error that points at Google and not at the replay.
  if (!(await supportCallbackWriteAllowed(organizationId, userId, state.authSessionId))) return voltar("erro=retorno_nao_verificavel", req);
  const admin = createAdminClient();
  const { error: nonceError } = await admin.from("calendar_oauth_nonces").insert({
    nonce: state.nonce,
    organization_id: organizationId,
    user_id: userId,
    expira_em: new Date(state.expiraEmMs).toISOString(),
  });
  if (nonceError) {
    // `23505` is uniqueness: the nonce has already been used. Any other error also
    // refuses — there's no way to guarantee single use without being able to write, and going on
    // would be opening the door precisely when the guard is unavailable.
    await audit({
      action: "agenda.google.conexao_falhou",
      organizationId,
      metadata: {
        reason: nonceError.code === "23505" ? "state_reutilizado" : "nonce_indisponivel",
        user_id: userId,
      },
    });
    return voltar("erro=retorno_nao_verificavel", req);
  }

  // 3. Exchanges the code for tokens.
  const leitura = await trocarCodigoPorToken(app, code, { agora: new Date() });
  if (!leitura.ok) {
    await audit({
      action: "agenda.google.conexao_falhou",
      organizationId,
      metadata: { reason: leitura.motivo, detalhe: leitura.detalhe, user_id: userId },
    });
    return voltar("erro=troca_de_codigo_falhou", req);
  }
  const token = leitura.token;

  // 4. Did the person uncheck any mandatory scope?
  const missing = escoposFaltando(token.scope);
  if (missing.length > 0) {
    await audit({
      action: "agenda.google.conexao_falhou",
      organizationId,
      metadata: { reason: "scope_missing", faltando: missing, user_id: userId },
    });
    return voltar("erro=permissao_incompleta", req);
  }

  // 5. Whose calendar it is, and in which time zone it lives.
  const account = await contaDaAgendaPrimaria(token.access_token);
  if (!account.ok) {
    // ─── Google's REASON was thrown away, and the screen told them to try again ──
    //
    // Measured in production on 2026-09-01: three attempts in a row, all
    // `{"reason":"conta_indisponivel","detalhe":"HTTP 403"}`. Google's body
    // — which says `accessNotConfigured`, `PERMISSION_DENIED` or whatever — already
    // came in `conta.erro` and died here: neither audit nor log.
    //
    // The cost isn't only diagnosis. A 403 for a disabled API does NOT pass with
    // time, and the screen said "Try again" — telling the person to repeat forever
    // a path that has no way of working. Wrong advice is worse
    // than none, because it takes the place of the right one.
    //
    // `classificarErroDoGoogle` already knew how to read that body and was already used in the rest
    // of the module. This was the only point that didn't call it.
    const classification = classificarErroDoGoogle(account.erro, "listar");
    await audit({
      action: "agenda.google.conexao_falhou",
      organizationId,
      metadata: {
        reason: "conta_indisponivel",
        detalhe: account.detalhe,
        // What was missing to diagnose without guessing.
        motivo_do_google: classification.motivo,
        mensagem_do_google: classification.mensagem,
        user_id: userId,
      },
    });
    // `sem_permissao` is the 403 that ISN'T quota — the classifier already separates the
    // two. It deserves its own screen because the action belongs to the installation's owner, in
    // Google Cloud, and not to the person who clicked.
    if (classification.desfecho === "sem_permissao") {
      return voltar("erro=google_recusou_o_acesso", req);
    }
    return voltar("erro=conta_indisponivel", req);
  }

  // 6. Encryption BEFORE writing. `encryptWebhookSecret` returns `null` when the
  //    installation's encryption key isn't active — and here that becomes a
  //    refusal in Portuguese, not the Postgres exception that names a partner.
  // ⚠️ WITHOUT `refresh_token` THE CONNECTION IS BORN DEAD, and the worst part is that it's born
  // looking alive. The whole argument for `prompt=consent` in the outbound route exists
  // to guarantee it comes; if it still doesn't come, storing `healthy` makes the
  // calendar work for an hour and stop quietly — the report arrives the
  // next day as "my calendar stopped syncing", far from here.
  //
  // Reconnection is the legitimate case where it may be missing: whoever already has a key
  // stored for THIS account doesn't need another. That's why the decision depends on
  // what already exists, and not only on what came now.
  let refreshAlreadyStored = false;
  if (!token.refresh_token) {
    const { data: existing } = await admin
      .from("calendar_connections")
      .select("oauth_refresh_token_encrypted")
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .eq("provider", PROVEDOR_GOOGLE)
      .eq("account_email", account.conta.email)
      .maybeSingle();
    refreshAlreadyStored = Boolean(existing?.oauth_refresh_token_encrypted);

    if (!refreshAlreadyStored) {
      await audit({
        action: "agenda.google.conexao_falhou",
        organizationId,
        metadata: { reason: "sem_token_de_renovacao", user_id: userId },
      });
      return voltar("erro=sem_token_de_renovacao", req);
    }
  }

  const encryptedAccess = await encryptWebhookSecret(admin, token.access_token);
  const encryptedRefresh = token.refresh_token ? await encryptWebhookSecret(admin, token.refresh_token) : null;
  if (!encryptedAccess || (token.refresh_token && !encryptedRefresh)) {
    await audit({
      action: "agenda.google.conexao_falhou",
      organizationId,
      metadata: { reason: "cifra_indisponivel", user_id: userId },
    });
    return voltar("erro=cifra_indisponivel", req);
  }

  // 7. Writes. `organization_id` and `user_id` come from the SIGNED `state`, never from
  //    the query — service role bypasses RLS, so the trusted source is mandatory.
  const { data: storedConnection, error: writeError } = await admin.from("calendar_connections").upsert(
    {
      organization_id: organizationId,
      user_id: userId,
      // The CONSTANT here too, although the literal was RIGHT: while the
      // only place that writes the right value writes it by hand, the canonical
      // symbol stays orphaned — and it was the orphanhood that let three reads
      // diverge without anything flagging it.
      provider: PROVEDOR_GOOGLE,
      account_email: account.conta.email,
      oauth_access_token_encrypted: encryptedAccess,
      // When Google didn't resend the key and one was already stored, the column
      // stays OUT of the upsert: `on conflict do update` only touches what it receives, so
      // omitting preserves. Sending `null` here would erase the key that makes the connection
      // survive the first hour — it's the same trap as `fundirTokens`, one
      // floor above.
      ...(encryptedRefresh ? { oauth_refresh_token_encrypted: encryptedRefresh } : {}),
      token_expires_at: token.expira_em,
      scopes: token.scope,
      status: "healthy",
      last_sync_error: null,
    },
    { onConflict: "organization_id,user_id,provider,account_email" },
  )
    .select("id")
    .single();

  if (writeError) {
    await audit({
      action: "agenda.google.conexao_falhou",
      organizationId,
      metadata: { reason: "upsert_falhou", detalhe: writeError.message, user_id: userId },
    });
    return voltar("erro=nao_consegui_guardar", req);
  }

  // 8. REGISTERS THE PRIMARY CALENDAR. Without this line the connection exists and syncs
  //    nothing: the cron reads `calendar_connection_calendars` with `.eq("counts_for_conflicts",
  //    true)` and, with the table empty, iterates ZERO calendars forever. Measured: until here
  //    there wasn't ONE insert into that table anywhere in production code — only in two test
  //    files, which is why they passed while the product synced nothing.
  //
  //    Everything it asks for is already at hand here: `external_calendar_id` is the e-mail itself
  //    (the `ContaDaAgenda` comment says the primary calendar's id IS the e-mail), and
  //    `counts_for_conflicts` is born `true` — exactly the cron's filter.
  //
  //    ⚠️ ONLY THE PRIMARY, and it's a DECISION and not a limitation: a Google account may have several
  //    calendars, and `contaDaAgendaPrimaria` reads one. Registering only it avoids the birthday
  //    calendar and third-party subscribed ones taking up the person's time without
  //    them having chosen it. Choosing among several is a screen, not a callback — and while that
  //    screen doesn't exist, the safe guess is the calendar that belongs to the person.
  if (storedConnection?.id) {
    const { error: calendarError } = await admin.from("calendar_connection_calendars").upsert(
      {
        organization_id: organizationId,
        connection_id: storedConnection.id,
        external_calendar_id: account.conta.email,
        name: account.conta.email,
        is_primary: true,
        // The time zone that until here only went to the audit. `null` when Google didn't send it:
        // whoever reads it treats absence as "I don't know" and falls back to the organization's zone — never UTC,
        // which is absence disguised as a choice.
        time_zone: account.conta.fuso,
      },
      { onConflict: "organization_id,connection_id,external_calendar_id" },
    );
    if (calendarError) {
      // Doesn't bring down the connection: it's stored and it's what the user asked for. But without the
      // calendar the sync goes mute, so this needs to be VISIBLE.
      await audit({
        action: "agenda.google.conexao_falhou",
        organizationId,
        metadata: { reason: "calendario_primario_nao_registrado", detalhe: calendarError.message, user_id: userId },
      });
    }
  }

  await audit({
    actorUserId: userId,
    actorAuthSessionId: state.authSessionId,
    action: "agenda.google.conexao_concluida",
    organizationId,
    metadata: { user_id: userId, account_email: account.conta.email, fuso: account.conta.fuso },
  });

  return voltar("ok=agenda_conectada", req);
}
