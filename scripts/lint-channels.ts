



import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";



import { nomeiaProvider } from "./lint-channels.pattern";

const ROOTS = ["app", "lib", "components", "workers"];
const ALLOWED = [
  /^lib\/channels\//,


  /^lib\/plataformas-de-anuncio\//,

  /^lib\/waha\//,

  /^lib\/database\.types\.ts$/,
];





const KNOWN_DEBT: { reason: string; files: string[] }[] = [
  {
    reason:
      "Superfície de TRANSPORTE do provider legado (control plane de sessão, " +
      "webhook receiver, download de mídia). Mesma natureza de `lib/waha/`, que " +
      "já é exceção: não são features perguntando identidade, são o próprio " +
      "canal. Saem junto com `lib/waha/` na Fase 3. O teste de rota entra pela " +
      "mesma porta: para exercitar a revogação por canal ele precisa montar as " +
      "duas linhas da união e dublar o cliente do transporte — sai quando a " +
      "rota que ele cobre sair.",
    files: [
      "app/api/v1/channel-sessions/[id]/qr/route.ts",
      "app/api/v1/channel-sessions/[id]/reconnect/route.ts",
      "app/api/v1/channel-sessions/[id]/route.test.ts",
      "app/api/v1/channel-sessions/[id]/route.ts",
      "app/api/v1/channel-sessions/route.ts",
      "app/api/v1/health/route.ts",
      "app/api/v1/onboarding/whatsapp/qr/route.ts",
      "app/api/v1/onboarding/whatsapp/session/route.ts",
      "app/api/v1/webhooks/waha/[token]/route.ts",
      "app/api/v1/webhooks/waha/route.ts",


      "app/app/connections/page.tsx",
      "app/onboarding/connect-whatsapp/page.tsx",
      "lib/agent-engine/edge/crm/session-reconciler.ts",
    ],
  },
  {
    reason:
      "Texto VISÍVEL ao usuário (cópia de tela) ou nome de campo de resposta de " +
      "API pública (`checks.waha`, `waha_ban`, `waha_sessions_count`, o código " +
      "de erro `waha_error`). Trocar é mudança de comportamento observável — " +
      "proibida nas Fases 0–2, e no caso do código de erro quebraria cliente de " +
      "API de terceiro. A cópia neutra de canal entra junto com o seletor de " +
      "canal da Fase 3a, que é quando o usuário passa a ter mais de um canal " +
      "para distinguir.",
    files: [
      "app/api/v1/admin/dashboard/kpis/route.ts",
      "app/api/v1/admin/tenants/[id]/health/route.ts",

      "app/api/v1/admin/tenants/[id]/route.ts",
      "app/design/sections/SectionPatterns.tsx",
      "app/onboarding/connect-whatsapp/_client.tsx",
      "components/admin/dashboard/AlertItem.tsx",
      "components/admin/dashboard/KPICards.tsx",
      "components/admin/tenants/HealthGrid.tsx",


      "components/admin/tenants/TenantOverview.test.tsx",
      "components/admin/tenants/TenantOverview.tsx",
      "components/connections/ConnectionsClient.tsx",

      "lib/api/errors.ts",
    ],
  },
  {
    reason:
      "(#118) Leem a COLUNA `channel_sessions.waha_session_name`. Aqui o nome do " +
      "provider está no SCHEMA, não na feature: nenhum destes pergunta 'é WAHA?' " +
      "— só leem o identificador da sessão pelo nome que a coluna tem hoje. " +
      "Limpar é renomear a coluna (migration + apêndice no baseline + toda a " +
      "leitura), que é a mesma mudança de schema que a Fase 3 do seam já prevê " +
      "ao absorver `lib/waha/`. Consertar aqui, antes disso, espalharia um " +
      "alias por 3 arquivos sem tirar o nome de lugar nenhum.",
    files: [
      "app/api/v1/ai/pacing/route.ts",


      "lib/agent-engine/edge/crm/session-reconciler.test.ts",
      // `components/connections/AntiBanSheet.tsx` SAIU desta lista: ele lia
      // `waha_session_name` como último degrau do NOME que o usuário vê, e por
      // isso um canal sem apelido aparecia no painel como `org_2dd5e6ea`. Agora
      // usa `nomeDoCanal`, que não conhece provedor nenhum. A catraca só encolhe.
    ],
  },
  {
    reason:
      "`WahaChannelAdapter` — o ChannelAdapter PRÉ-seam do agent-engine (F2-25), " +
      "abstração paralela à de `lib/channels/`. Unificar as duas é decisão de " +
      "arquitetura com superfície própria, não passo de um lint.",
    files: ["lib/agent-engine/agent/followup-turn.ts", "lib/agent-engine/agent/inbound-turn.ts"],
  },
  {
    reason:
      "Menção em COMENTÁRIO/prosa técnica — não há acoplamento nenhum no código. " +
      "O regex é o da doutrina (que fala em 'string') e não distingue prosa de " +
      "código. Medido ao vivo nesta task: o comentário que eu escrevi explicando " +
      "de onde uma função tinha saído virou um infrator novo. Reescrever prosa " +
      "correta ('o container converte o áudio no servidor') para escapar de um " +
      "regex PIORA o código — por isso a decisão é registrar, não reescrever.",
    files: [
      "lib/agent-engine/edge/channel/waha-adapter.ts",
      "lib/agent-engine/edge/crm/send-message.ts",
      "lib/agent-engine/env.ts",
      "lib/ai/runtime/finalize.ts",
      "lib/env.ts",
      "lib/followup/reactivity.ts",
      "lib/messaging/media/waha-source.ts",
      "workers/agent-worker/main.ts",
    ],
  },
];

const DEBT = new Set(KNOWN_DEBT.flatMap((g) => g.files));


function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : walk(p);
    return /\.tsx?$/.test(e.name) ? [p.split(sep).join("/")] : [];
  });
}





function whereNames(content: string): { linha: number; texto: string }[] {
  return content
    .split("\n")
    .map((text, i) => ({ linha: i + 1, texto: text.trim() }))
    .filter(({ texto: textLocal }) => nomeiaProvider(textLocal))
    .map(({ linha: row, texto: textLocal2 }) => ({
      linha: row,
      texto: textLocal2.length > 96 ? `${textLocal2.slice(0, 96)}…` : textLocal2,
    }));
}

const offenders = ROOTS.flatMap(walk)
  .filter((f) => !ALLOWED.some((re) => re.test(f)))
  .filter((f) => nomeiaProvider(readFileSync(f, "utf8")));

const newValue = offenders.filter((f) => !DEBT.has(f));
const stale = [...DEBT].filter((f) => !offenders.includes(f)).sort();

if (newValue.length) {
  console.error(
    "Nome de provider fora de lib/channels/ (doutrina restricao-de-canal, invariante 1):",
  );
  for (const f of newValue.sort()) {
    console.error(`  ${f}`);
    for (const { linha: rowLocal, texto: textLocal3 } of whereNames(readFileSync(f, "utf8"))) {
      console.error(`      linha ${rowLocal}: ${textLocal3}`);
    }
  }
  console.error(
    "\nPergunte uma CAPACIDADE (`capabilitiesOf`), peça o adapter (`getAdapter`) ou o\n" +
      "identificador da sessão (`resolveSessionRef`) — nunca nomeie o provider.\n" +
      "\nSe a linha acusada for um COMENTÁRIO: a cerca não distingue comentário de\n" +
      "código, e isso é deliberado — separar exigiria remover comentários antes de\n" +
      "casar, e um removedor de comentários apaga `\"http://waha:3000\"` e as URLs do\n" +
      "Graph que moram DENTRO de string, criando falso negativo (a mesma classe da\n" +
      "issue #118). Reescreva a prosa sem o nome: cite a seção da doutrina pelo\n" +
      "assunto (`a seção de anti-banimento`), não pelo provider.",
  );
}

if (stale.length) {
  console.error(
    "\nEntradas de KNOWN_DEBT que já não vazam (ou o arquivo sumiu) — apague-as de\n" +
      "scripts/lint-channels.ts para a catraca não afrouxar:",
  );
  for (const f of stale) console.error(`  ${f}`);
}

if (newValue.length || stale.length) process.exit(1);

console.info(`lint-channels: ok (${DEBT.size} arquivos de dívida conhecida, nenhum novo)`);
