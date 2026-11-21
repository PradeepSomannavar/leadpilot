/** GET /api/v1/system/version — estado da atualização para a tela. */
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { semSmtpNaInstalacao } from "@/lib/email/estado";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  runtimeIdentity,
  runtimeConfirmationSchema,
  newerOfficialRelease,
  supportsForcedUpdate,
} from "@/lib/system/runtime-identity";
import { extractChangelogRange } from "@/lib/system/changelog";
import { retratoDoHostVelho } from "@/lib/system/retrato";
import {
  isRunStale,
  rodadaDoBancoDaLinha,
  rollbackDesmentidoPeloApp,
  rollbackFoiSuperado,
  sucessoJaInstalado,
  type RunStatus,
  type RunStep,
} from "@/lib/system/update-run";

export const dynamic = "force-dynamic";

/** Sem notícia do agente por 24h, a tela ensina o caminho manual. */
const AGENT_OFFLINE_AFTER_MS = 24 * 60 * 60 * 1000;

export async function GET(_req: NextRequest): Promise<Response> {
  const user = await loadAuthUser();
  // `unauthenticated` (não `unauthorized`): esse último é reservado ao segredo
  // interno das rotas host↔app (lib/api/errors.ts) — aqui falta é sessão.
  if (!user) return fail("unauthenticated", "Log in to continue.", 401);

  const db = createAdminClient();
  const { data: version, error: versionError } = await db
    .from("system_version")
    .select(
      "runtime_confirmation, current_version, latest_version, off_release, compare_failed, has_known_release, changelog_raw, agent_last_seen_at, updated_at",
    )
    .eq("id", 1)
    .maybeSingle();

  // Sem checar o erro, uma falha de leitura vira `current = ""` em silêncio —
  // e mais abaixo isso poderia se disfarçar de "sem atualização disponível".
  if (versionError) {
    logger.error("[system/version] leitura de system_version falhou", {
      error: versionError.message,
    });
    return fail("internal_error", "I couldn't read the update's state.", 500);
  }

  const now = new Date();
  const identity = runtimeIdentity(version?.runtime_confirmation, version?.agent_last_seen_at, now);
  const observation = runtimeConfirmationSchema.safeParse(version?.runtime_confirmation);
  const current =
    identity.status === "legacy" ? (version?.current_version ?? "") : (identity.base_version ?? "");

  // `from_version`/`to_version`/`log_tail` NÃO são enfeite: numa falha, a
  // versão do `system_version` é o `git describe` do HOST, e o checkout já …
  const { data: run, error: runError } = await db
    .from("system_update_runs")
    .select(
      "id, status, last_step, dispatched_at, finished_at, from_version, to_version, log_tail, disputa_de_banco, retentativas_do_banco, passada_do_banco, requested_by",
    )
    .order("dispatched_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (runError) {
    logger.error("[system/version] leitura do run mais recente falhou", {
      error: runError.message,
    });
    return fail("internal_error", "I couldn't read the update's state.", 500);
  }

  const lastSeen = version?.agent_last_seen_at ? Date.parse(version.agent_last_seen_at) : NaN;

  // Legacy heartbeats retain their temporal guard, explicitly unverified.
  // Modern observations require all applicable services, identity and freshness.
  const rollbackSuperado =
    identity.status === "legacy" &&
    rollbackFoiSuperado(version?.updated_at, run?.finished_at, current, run);
  const falhaDesmentidaPeloApp = rollbackDesmentidoPeloApp(run, process.env.APP_VERSION, identity);
  const falhaSuperada =
    (run?.status === "failed_rolled_back" || run?.status === "failed") &&
    (rollbackSuperado || falhaDesmentidaPeloApp);
  // O outro lado do mesmo silêncio: o run deu CERTO e o host ainda não bateu.
  const acabouDeInstalar = sucessoJaInstalado(version?.updated_at, run?.finished_at, run, now);

  // Quem pode AFIRMAR versão instalada é o host, e só ele — `current`. O único
  // run que sobrepõe isso é o rollback:
  const running =
    identity.status === "legacy" &&
    run?.status === "failed_rolled_back" &&
    run.from_version &&
    !rollbackSuperado &&
    !falhaDesmentidaPeloApp
      ? run.from_version
      : current;

  if (!user.is_platform_admin) {
    return ok({ current_version: running, is_owner: false, identity });
  }

  const latest = version?.latest_version ?? "";
  // A faixa INTEIRA entre o que está no ar e o que vai entrar, não só a seção
  // da versão-alvo. Mostrar só a alvo perdia aviso:
  const faixa = latest
    ? extractChangelogRange(version?.changelog_raw ?? "", latest, running)
    : null;

  // #2755 (item 3) — quem administra a instalação precisa VER que ela não envia
  // e-mail.
  const smtpConfigurado = !(await semSmtpNaInstalacao());

  return ok({
    current_version: running,
    identity,
    runtime_services: observation.success ? observation.data.services : null,
    official_latest_version: observation.success
      ? (observation.data.published_release ?? "")
      : (version?.latest_version ?? ""),
    manual_reconciliation_required: identity.customized === true,
    is_owner: true,
    force_update_supported: supportsForcedUpdate(
      version?.runtime_confirmation,
      version?.agent_last_seen_at,
      now,
    ),
    smtp_configured: smtpConfigurado,
    latest_version: latest,
    update_available:
      // `!acabouDeInstalar` é o degrau histórico: na janela logo após um
      // sucesso, o host ainda não bateu, `current` nomeia a versão antiga e a …
      Boolean(latest) &&
      !acabouDeInstalar &&
      (identity.status === "legacy"
        ? latest !== running
        : identity.status === "confirmed" && newerOfficialRelease(running, latest) === true),
    off_release:
      identity.status === "legacy" ? (version?.off_release ?? false) : identity.customized === true,
    // Sem isto, a tela lê "sem versão nova anunciada" como "você está em dia" —
    // e uma instalação atrasada cujo host não conseguiu comparar é informada de …
    compare_failed:
      (version?.compare_failed ?? false) || !["legacy", "confirmed"].includes(identity.status),
    // Só importa quando `off_release` e sem `latest_version` — distingue "à
    // frente da última publicada" (existe release, já contida no HEAD) de …
    has_known_release: version?.has_known_release ?? true,
    agent_online: !Number.isNaN(lastSeen) && now.getTime() - lastSeen < AGENT_OFFLINE_AFTER_MS,
    // A IDADE DO RETRATO (#3488). `agent_online` sozinho não alcança:
    agent_stale: retratoDoHostVelho(version?.agent_last_seen_at, now),
    // Desde quando o retrato é o que é — a tela diz "sem notícias desde 14h45"
    // em vez de um "não sei" sem idade, que não ajuda ninguém a decidir se …
    agent_last_seen_at: version?.agent_last_seen_at ?? null,
    // A janela em que a atualização TERMINOU e o host ainda não contou.
    just_updated: acabouDeInstalar,
    notes:
      faixa && faixa.secoes.length > 0
        ? {
            // Consolidados no topo, cada um dizendo de que versão veio:
            requires_attention: faixa.secoes
              .filter((s) => s.requiresAttention)
              .map((s) => ({ version: s.version, texto: s.requiresAttention ?? "" })),
            sections: faixa.secoes.map((s) => ({ version: s.version, body: s.body })),
            // `false` = o texto recebido não alcança a versão que está no ar, e
            // a última seção da lista pode estar cortada no meio da frase.
            complete: faixa.completa,
          }
        : null,
    run: run
      ? {
          id: run.id,
          // A tela CONTA o tempo desde aqui. Sem esta data, o intervalo entre o
          // clique e o agente pegar o pedido é uma lista de quatro círculos …
          dispatched_at: run.dispatched_at,
          // `unknown` é derivado aqui, não gravado: um agente morto não
          // consegue anunciar a própria morte.
          status:
            run.status === "dispatched" && isRunStale(run.dispatched_at, now)
              ? ("unknown" as const)
              : (run.status as RunStatus),
          last_step: (run.last_step as RunStep | null) ?? null,
          from_version: run.from_version ?? "",
          to_version: run.to_version ?? "",
          // Quando o run fechou — é a hora que o aviso da volta automática
          // mostra ("às 14h10"). Nulo enquanto o run ainda está em curso.
          finished_at: run.finished_at ?? null,
          // "Ninguém pediu isto": o run da volta automática nasce sem autor
          // (o `agent.sh` manda o fato, não um pedido).
          volta_automatica:
            run.requested_by === null &&
            run.finished_at != null &&
            run.finished_at === run.dispatched_at,
          log_tail: run.log_tail ?? "",
          superseded: falhaSuperada,
          // O que a rodada contou sobre o banco — disputa, retentativas e em
          // qual passada fechou.
          rodada_do_banco: rodadaDoBancoDaLinha(run),
        }
      : null,
  });
}
