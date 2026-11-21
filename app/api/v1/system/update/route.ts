import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/system/update — o clique do dono. */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdminEscrita,
} from "@/lib/auth/requirePlatformAdmin";
import { loadAuthUser } from "@/lib/auth/server";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  runtimeIdentity,
  newerOfficialRelease,
  supportsForcedUpdate,
} from "@/lib/system/runtime-identity";
import { ehVersaoPublicada, isRunStale } from "@/lib/system/update-run";

export const dynamic = "force-dynamic";

const RUN_IN_PROGRESS_MESSAGE = "An update is already in progress.";
const SEM_FALHA_PARA_DESFAZER = "There's no failed update to undo right now.";
const SEM_FALHA_PARA_FORCAR = "There's no failed update to force right now.";

/**
 * O corpo é lido com folga de propósito: o clique antigo da própria tela manda
 * `{}` (e uma versão ainda mais antiga nem corpo manda).
 */
const corpoDoPedido = z.object({ rollback: z.boolean().optional(), force: z.boolean().optional() });

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const user = await loadAuthUser();
  // `unauthenticated` (não `unauthorized`): esse último é reservado ao segredo
  // interno das rotas host↔app (lib/api/errors.ts) — aqui falta é sessão.
  if (!user) return fail("unauthenticated", "Log in to continue.", 401);
  // Atualizar o servidor é ESCRITA da instalação: support_readonly e sessão com
  // dívida de MFA não disparam. O 401 acima fica: sem sessão é `unauthenticated`.
  try {
    await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(
      err,
      undefined,
      "Only the server owner can update the system.",
    );
  }

  const db = createAdminClient();
  const { data: version, error: versionError } = await db
    .from("system_version")
    .select(
      "current_version, latest_version, runtime_confirmation, agent_last_seen_at, compare_failed",
    )
    .eq("id", 1)
    .maybeSingle();

  // Sem checar o erro, uma falha de leitura (outage, rede) vira `current`/
  // `latest` vazios — e cai direto no 409 "você já está em dia" abaixo.
  if (versionError) {
    logger.error("[system/update] leitura de system_version falhou", {
      error: versionError.message,
    });
    return fail("internal_error", "I couldn't read the update's state.", 500);
  }

  const identity = runtimeIdentity(version?.runtime_confirmation, version?.agent_last_seen_at);
  const current =
    identity.status === "legacy" ? (version?.current_version ?? "") : (identity.base_version ?? "");
  const latest = version?.latest_version ?? "";

  const corpo = corpoDoPedido.safeParse(await req.json().catch(() => ({})));
  // Força e volta são dois pedidos distintos sobre o MESMO run de falha;
  const querForcar = corpo.success && corpo.data.force === true;
  const querVoltar = corpo.success && corpo.data.rollback === true && !querForcar;

  // A customized image must be reconciled, including on rollback: replacing
  // it with a public tag would silently remove patches.
  if (identity.customized === true) {
    return fail(
      "state_conflict",
      "This installation is custom. Reconcile the changes before swapping the images.",
      409,
    );
  }
  if (identity.status !== "legacy" && identity.status !== "confirmed") {
    return fail(
      "state_conflict",
      "The services' execution hasn't been confirmed yet. Wait for the server's next check.",
      409,
    );
  }
  if (
    !querVoltar &&
    !querForcar &&
    (version?.compare_failed ||
      (identity.status === "confirmed" && newerOfficialRelease(current, latest) !== true))
  ) {
    return fail(
      "state_conflict",
      "There's no later confirmed update for this installation.",
      409,
    );
  }

  if (
    querForcar &&
    !supportsForcedUpdate(version?.runtime_confirmation, version?.agent_last_seen_at)
  ) {
    return fail(
      "state_conflict",
      "The server agent hasn't confirmed support for redoing the update from the screen yet.",
      409,
    );
  }

  // O pedido de VOLTAR não é uma atualização qualquer: o alvo é a versão de
  // onde a última tentativa SAIU (`from_version`), nunca a última publicada …
  let alvoDaVolta = "";
  // A frase que o botão de força executa e o `--to` que sai dela — derivados do
  // MESMO run de falha, como `comandoDeVolta` faz na tela.
  let alvoDaForca = "";
  let comandoDaForca = "";
  let runAnteriorDaForca = "";
  if (querVoltar) {
    const { data: ultimaTentativa, error: leituraFalha } = await db
      .from("system_update_runs")
      .select("id, status, from_version")
      .order("dispatched_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (leituraFalha) {
      logger.error("[system/update] leitura do run da volta falhou", {
        error: leituraFalha.message,
      });
      return fail("internal_error", "I couldn't read the last update.", 500);
    }

    const falhou =
      ultimaTentativa?.status === "failed" || ultimaTentativa?.status === "failed_rolled_back";
    const de = (ultimaTentativa?.from_version ?? "").trim();
    if (!falhou || !de) return fail("state_conflict", SEM_FALHA_PARA_DESFAZER, 409);

    // O MESMO critério do `comandoDeVolta` da tela: só há volta com NOME
    // quando a versão de onde se saiu é uma versão publicada.
    if (!ehVersaoPublicada(de)) {
      return fail(
        "state_conflict",
        "I don't know which version to go back to: the last update came from an installation with no published version. Whoever has access to the server can run the command the screen shows.",
        409,
      );
    }
    // O agente faz `update.sh --to <isto>`, e as tags do repositório levam o
    // "v" — `git describe` devolve com ele, mas nem toda fonte guarda assim.
    alvoDaVolta = /^v/i.test(de) ? de : `v${de}`;
  }

  // O MESMO run de falha da volta, e a MESMA conta que a tela faz em
  // `comandoDeVolta`:
  if (querForcar) {
    const { data: ultimaTentativa, error: leituraFalha } = await db
      .from("system_update_runs")
      .select("id, status, from_version")
      .order("dispatched_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (leituraFalha) {
      // Silêncio aqui mudaria a AÇÃO: o botão executaria `--force` sem `--to`
      // enquanto a tela ao lado prometia o retorno para a versão anterior.
      logger.error("[system/update] leitura do run da força falhou", {
        error: leituraFalha.message,
      });
      return fail("internal_error", "Couldn't build the force request.", 500);
    }

    const falhou =
      ultimaTentativa?.status === "failed" || ultimaTentativa?.status === "failed_rolled_back";
    // Sucesso não tem o que forçar: a tela só abre o botão num estado de
    // falha, e um clique velho (ou cliente desatualizado) cai aqui.
    if (!falhou) return fail("state_conflict", SEM_FALHA_PARA_FORCAR, 409);

    // Espelho literal de `UpdatePanel.comandoDeVolta`, incluída a SEM normalizar
    // mais do que ela normaliza:
    const anterior = (ultimaTentativa?.from_version ?? "").replace(/^v/i, "");
    const publicada = ehVersaoPublicada(anterior);
    comandoDaForca = publicada
      ? `bash hostgator-setup-kit/update.sh --to v${anterior} --force`
      : "bash hostgator-setup-kit/update.sh --force";
    alvoDaForca = publicada ? `v${anterior}` : "";
    runAnteriorDaForca = ultimaTentativa?.id ?? "";
  }

  // Só a força (e a volta) passa por aqui: `latest === current` é exatamente o
  // estado de falha que o botão existe para sair — o checkout já deu certo, o …
  if (!querVoltar && !querForcar && (!latest || latest === current)) {
    return fail("state_conflict", "You're already on the latest version.", 409);
  }

  const { data: running } = await db
    .from("system_update_runs")
    .select("id, status, dispatched_at")
    .eq("status", "dispatched")
    .order("dispatched_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (running) {
    if (!isRunStale(running.dispatched_at, new Date())) {
      return fail("state_conflict", RUN_IN_PROGRESS_MESSAGE, 409);
    }
    // Run "dispatched" vencido (>15min, RUN_STALE_AFTER_MS): o agente do host
    // morreu no meio (crash, VPS reiniciada, bug) sem nunca reportar o …
    const { error: staleError } = await db
      .from("system_update_runs")
      .update({
        status: "failed",
        finished_at: new Date().toISOString(),
        log_tail:
          "Run abandoned: the host agent didn't report the outcome in time (agent stopped or stuck).",
      })
      .eq("id", running.id)
      .eq("status", "dispatched");
    if (staleError) {
      logger.error("[system/update] não consegui expirar o run travado", {
        error: staleError.message,
        runId: running.id,
      });
      return fail("internal_error", "I couldn't release the stuck update.", 500);
    }
  }

  // O alvo do run: a força pedida (#2756), a volta pedida (#2757) ou — no
  // caminho de sempre — a última release publicada.
  const alvo = alvoDaForca || alvoDaVolta || latest;

  const { data: run, error } = await db
    .from("system_update_runs")
    .insert({
      from_version: current,
      to_version: alvo,
      status: "dispatched",
      force_requested: querForcar,
      requested_by: user.id,
    })
    .select()
    .single();

  if (error) {
    // A preparação de extensão e a atualização dividem a mesma cerca no
    // banco (migration 0271). A recusa tem uma saída pela gestão, não é uma pane.
    if (error.code === "P0001" && error.message === "extension_preparation_in_progress") {
      return fail(
        "state_conflict",
        "There's an extension in preparation. Open Extensions: in Recent activity, whoever requested it can resume the request, and any installation owner can cancel it before updating the system.",
        409,
      );
    }
    // O índice único parcial `uniq_system_update_runs_dispatched` (migration
    // 0090) é a garantia de banco contra dois cliques quase simultâneos:
    if (error.code === "23505") {
      return fail("state_conflict", RUN_IN_PROGRESS_MESSAGE, 409);
    }
    logger.error("[system/update] insert do run falhou", { error: error.message });
    return fail("internal_error", "I couldn't register the update request.", 500);
  }

  if (!run) {
    return fail("internal_error", "I couldn't register the update request.", 500);
  }

  // O run criado acima é a ordem — e é a ÚNICA. Havia aqui um segundo write
  // (`update_requested_at/by` em `system_version`) que respondia à mesma …

  // A prova de que o clique virou comando (#2756): a frase derivada aqui é a
  // MESMA que a tela mostra ao lado do botão, e este log é o que diz, sem SSH …
  if (querForcar) {
    logger.info("[system/update] força pedida", {
      comando: comandoDaForca,
      alvo,
      run_anterior: runAnteriorDaForca,
    });
  }

  await audit({
    action: "system.update_requested",
    actorUserId: user.id,
    resourceType: "system_update_run",
    resourceId: run.id,
    // `rollback` distingue o pedido de voltar do de atualizar: são a MESMA
    // ação no banco e no agente, e a auditoria é o lugar onde os dois ficam …
    metadata: {
      from_version: current,
      to_version: alvo,
      rollback: querVoltar,
      ...(querForcar ? { force: true, comando: comandoDaForca } : {}),
    },
    actingAsPlatformAdmin: true,
  });

  return ok({ run_id: run.id, to_version: alvo });
}
