import pg from "pg";

import { carregarEnvLocal, credenciaisSupabaseDeTeste, anunciarDestino } from "./lib/env-de-teste";
import {
  metadataComGate,
  montarPreflights,
  type CtxAtivacao,
  type Resultado,
  type Status,
} from "./lib/gate-ativacao";
import { lerModoDoGate, ttlDaAutorizacaoMs } from "../lib/ai/elegibilidade/gate";
import { lerModoDeAcessoDaIa } from "../lib/ai/elegibilidade/pre-go-live";

// ─── Args ─────────────────────────────────────────────────────────────────

const ARGV = process.argv.slice(2);
const flag = (n: string) => ARGV.includes(`--${n}`);
const option = (n: string): string | undefined => {
  const i = ARGV.indexOf(`--${n}`);
  return i >= 0 && ARGV[i + 1] && !ARGV[i + 1]!.startsWith("--") ? ARGV[i + 1] : undefined;
};

const MODE_ORG = option("org");
const CHANNEL_REF = option("channel");
const APPLY = flag("apply");
const ROLLBACK = flag("rollback");
const ALVO_MODO: "allowlist" | "open" = ROLLBACK ? "open" : "allowlist";
const ICON: Record<Status, string> = { PASS: "✅", WARN: "⚠️ ", FAIL: "❌", INFO: "ℹ️ " };



const env = carregarEnvLocal();
const creds = credenciaisSupabaseDeTeste();
anunciarDestino("ativar-gate-elegibilidade-ia", creds);

const DB_URL = env.SUPABASE_DB_URL ?? creds.dbUrl ?? "";
if (DB_URL === "") {
  console.error("\n❌ SUPABASE_DB_URL ausente — este script fala direto com o Postgres.\n");
  process.exit(2);
}
const pool = new pg.Pool({ connectionString: DB_URL, max: 3 });

const ROOT = process.cwd();
const TTL_MS = ttlDaAutorizacaoMs(process.env);



interface Channel {
  id: string;
  organization_id: string;
  org_nome: string;
  waha_session_name: string;
  phone_number: string | null;
  display_name: string | null;
  status: string;
  metadata: Record<string, unknown>;
}

async function listChannelsFromOrg(orgId: string): Promise<void> {
  const { rows } = await pool.query(
    `select cs.id, cs.waha_session_name, cs.phone_number, cs.display_name, cs.status,
            cs.metadata->>'ai_gate' as ai_gate, coalesce(o.display_name, o.legal_name, o.slug) as org_nome
       from channel_sessions cs join organizations o on o.id = cs.organization_id
      where cs.organization_id = $1 order by cs.created_at`,
    [orgId],
  );
  if (rows.length === 0) {
    console.info(`\nNenhum canal para a organização ${orgId}.\n`);
    return;
  }
  console.info(`\nCanais da organização "${rows[0].org_nome as string}" (${orgId}):\n`);
  for (const r of rows) {
    const mode = lerModoDoGate(r.ai_gate);
    console.info(
      `  ${r.id as string}\n` +
        `    sessão: ${r.waha_session_name as string}  ·  número: ${(r.phone_number as string) ?? "(sem)"}  ·  nome: ${(r.display_name as string) ?? "(sem)"}\n` +
        `    status: ${r.status as string}  ·  gate: ${mode === "allowlist" ? "🔒 allowlist" : "🔓 open (padrão)"}\n`,
    );
  }
  console.info("Inspecionar um: --channel <id> (dry-run). Ligar: --channel <id> --apply.\n");
}

async function resolveChannel(ref: string): Promise<Channel> {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref);
  const digits = ref.replace(/\D/g, "");
  const { rows } = await pool.query(
    `select cs.id, cs.organization_id, coalesce(o.display_name, o.legal_name, o.slug) as org_nome, cs.waha_session_name,
            cs.phone_number, cs.display_name, cs.status, cs.metadata
       from channel_sessions cs join organizations o on o.id = cs.organization_id
      where ($1::boolean and cs.id = $2::uuid)
         or (length($3) >= 8 and regexp_replace(coalesce(cs.phone_number,''), '\\D', '', 'g') like '%' || $3)
         or cs.waha_session_name = $4 or cs.display_name = $4`,
    [isUuid, isUuid ? ref : "00000000-0000-0000-0000-000000000000", digits, ref],
  );
  if (rows.length === 0) throw new Error(`Nenhum canal casa "${ref}" (id, telefone, waha_session_name ou display_name).`);
  if (rows.length > 1) {
    throw new Error(
      `"${ref}" casa ${rows.length} canais: ${rows.map((r) => `${r.id as string} (${(r.display_name as string) ?? (r.waha_session_name as string)})`).join(", ")}. Use o id.`,
    );
  }
  const r = rows[0];
  return {
    id: r.id as string,
    organization_id: r.organization_id as string,
    org_nome: r.org_nome as string,
    waha_session_name: r.waha_session_name as string,
    phone_number: (r.phone_number as string | null) ?? null,
    display_name: (r.display_name as string | null) ?? null,
    status: r.status as string,
    metadata: (r.metadata as Record<string, unknown>) ?? {},
  };
}




async function applyWrite(canal: Channel): Promise<void> {
  const depois = metadataComGate(canal.metadata, ALVO_MODO);
  const cliente = await pool.connect();
  try {
    await cliente.query("begin");
    const before = await cliente.query(
      `select metadata->>'ai_gate' as g, metadata->>'ai_gate_mode' as m
         from channel_sessions where id = $1 and organization_id = $2 for update`,
      [canal.id, canal.organization_id],
    );
    if (before.rows.length === 0) throw new Error("o canal sumiu entre o preflight e a escrita");
    if (lerModoDoGate(before.rows[0].g) === ALVO_MODO && (before.rows[0].m ?? null) === ALVO_MODO) {
      await cliente.query("rollback");
      console.info(`\nℹ️  os DOIS campos do gate JÁ estavam em "${ALVO_MODO}" — nada a escrever.\n`);
      return;
    }
    const res = await cliente.query(
      `update channel_sessions
          set metadata = jsonb_set(
                jsonb_set(coalesce(metadata, '{}'::jsonb), '{ai_gate}', to_jsonb($3::text), true),
                '{ai_gate_mode}', to_jsonb($4::text), true
              ),
              updated_at = now()
        where id = $1 and organization_id = $2`,
      [canal.id, canal.organization_id, depois.ai_gate, depois.ai_gate_mode],
    );
    if (res.rowCount !== 1) throw new Error(`update afetou ${res.rowCount} linha(s), esperado 1 — revertendo`);
    const stored = await cliente.query(
      `select metadata->>'ai_gate' as g, metadata->>'ai_gate_mode' as m
         from channel_sessions where id = $1 and organization_id = $2`,
      [canal.id, canal.organization_id],
    );
    // A leitura que decide é a do MOTOR: `lerModoDeAcessoDaIa` é quem separa o
    // pre-go-live for the origin-based allowlist.
    const read = { ai_gate: stored.rows[0].g, ai_gate_mode: stored.rows[0].m };
    const readOfEngine = lerModoDeAcessoDaIa(read);
    if (lerModoDoGate(read.ai_gate) !== ALVO_MODO || readOfEngine !== ALVO_MODO) {
      throw new Error(
        `o motor leria "${readOfEngine}" depois da escrita, esperado "${ALVO_MODO}" — revertendo`,
      );
    }
    await cliente.query("commit");
    console.info(
      `\n✅ ESCRITO. channel_sessions.metadata:\n` +
        `   ai_gate: ${JSON.stringify(before.rows[0].g ?? null)} → "${depois.ai_gate as string}"\n` +
        `   ai_gate_mode: ${JSON.stringify(before.rows[0].m ?? null)} → "${depois.ai_gate_mode as string}"\n` +
        `   o motor agora lê: ${readOfEngine}\n`,
    );
  } catch (e) {
    await cliente.query("rollback").catch(() => {});
    throw e;
  } finally {
    cliente.release();
  }
}

// ─── Main ─────────────────────────────────────────────────────────────────

async function main(): Promise<number> {
  console.info(`\n${"═".repeat(78)}`);
  console.info(
    `  GATE DE ELEGIBILIDADE DA IA — ${ROLLBACK ? "ROLLBACK (desligar)" : "ativação"} · ` +
      `${APPLY ? "MODO --apply (ESCREVE)" : "DRY-RUN (não escreve nada)"}`,
  );
  console.info(`${"═".repeat(78)}\n`);

  if (MODE_ORG) {
    await listChannelsFromOrg(MODE_ORG);
    return 0;
  }
  if (!CHANNEL_REF) {
    console.error("Faltou --channel <id|telefone|nome>  (ou --org <id> para listar).\n");
    return 2;
  }

  const canal = await resolveChannel(CHANNEL_REF);
  console.info(
    `Canal: ${canal.id}\n` +
      `  org: "${canal.org_nome}" (${canal.organization_id})\n` +
      `  sessão: ${canal.waha_session_name}  ·  número: ${canal.phone_number ?? "(sem)"}  ·  status: ${canal.status}\n` +
      `  gate agora: ${lerModoDoGate(canal.metadata.ai_gate)}\n` +
      `  TTL de autorização: ${Math.round(TTL_MS / 86_400_000)} dias (AI_ALLOWLIST_TTL_DAYS)\n`,
  );

  const ctx: CtxAtivacao = {
    pool,
    organizationId: canal.organization_id,
    channelSessionId: canal.id,
    channelMetadata: canal.metadata,
    raiz: ROOT,
    ttlMs: TTL_MS,
    alvoModo: ALVO_MODO,
    rollback: ROLLBACK,
    opcoes: {
      permitirSemAgente: flag("permitir-sem-agente"),
      campanhasPerigosasOk: flag("campanhas-perigosas-ok"),
      tamAmostra: Number(option("amostra") ?? "25") || 25,
    },
  };

  let hadFail = false;
  let hadWarn = false;
  for (const { nome: name, run } of montarPreflights(ctx)) {
    let r: Resultado;
    try {
      r = await run();
    } catch (e) {
      r = { status: "FAIL", detalhe: `o preflight lançou: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (r.status === "FAIL") hadFail = true;
    if (r.status === "WARN") hadWarn = true;
    console.info(`${ICON[r.status]} ${name}`);
    console.info(`   ${r.detalhe}`);
    for (const l of r.linhas ?? []) console.info(`   ${l}`);
    console.info("");
  }

  console.info("─".repeat(78));
  const cmdApply = `tsx --env-file=.env scripts/ativar-gate-elegibilidade-ia.ts --channel ${canal.id}${ROLLBACK ? " --rollback" : ""} --apply`;
  const cmdRollback = `tsx --env-file=.env scripts/ativar-gate-elegibilidade-ia.ts --channel ${canal.id} --rollback --apply`;

  if (!APPLY) {
    console.info("DRY-RUN — nada foi escrito.");
    if (hadFail) {
      console.info("\n❌ Há preflight(s) FAIL — o --apply seria RECUSADO. Resolva-os primeiro.\n");
      return 1;
    }
    console.info(
      `\n${hadWarn ? "⚠️  Há WARN(s) — leia acima antes de aplicar." : "Todos os preflights passaram."}\n` +
        `Para APLICAR:\n  ${cmdApply}\n` +
        `Para DESLIGAR depois:\n  ${cmdRollback}\n`,
    );
    return 0;
  }

  if (hadFail) {
    console.info("\n❌ --apply RECUSADO: há preflight(s) FAIL acima. Nada foi escrito.\n");
    return 1;
  }
  console.info(`Preflights ok. Aplicando a ÚNICA escrita (metadata.ai_gate = "${ALVO_MODO}")...`);
  await applyWrite(canal);
  console.info(
    `Rollback a qualquer momento:\n  ${
      ROLLBACK
        ? `tsx --env-file=.env scripts/ativar-gate-elegibilidade-ia.ts --channel ${canal.id} --apply`
        : cmdRollback
    }\n`,
  );
  return 0;
}

main()
  .then(async (code) => {
    await pool.end();
    process.exit(code);
  })
  .catch(async (e) => {
    console.error("\n💥", e instanceof Error ? e.message : e);
    await pool.end().catch(() => {});
    process.exit(3);
  });
