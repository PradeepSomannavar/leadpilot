# Groups of WhatsApp in inbox: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** groups of WhatsApp chosen by number appear in the inbox, with history and answer
manual by attendants; the AI never responds.

**Architecture:** a list of groups allowed per session (`channel_session_groups`) decides the
that the input accepts. The accepted message enters `conversations`/`messages` with `is_group = true`
and a "group contact" (`contacts.kind = 'whatsapp_group'`). The bank stops routing group and
emits `message.group_received`, not `message.received`, for group chat: all
current consumers are left out by construction. The filter `ignore.groups` of WAHA becomes
ownership of this functionality.

**Tech Stack:** Next.js 16 route handlers, Supabase (Postgres + RLS), WAHA NOWEB, Vitest,
`pnpm test:db` (Postgres real), React 19.

**Spec:** `docs/superpowers/specs/2026-09-23-grupos-na-inbox-design.md`

## Global Constraints

- All new table: `organization_id uuid not null references organizations(id) on delete cascade` + RLS `tenant_isolation_<tabela>_all` via `fn_user_org_ids()`.
- Service role (admin client) filters `organization_id` manually, coming from a trusted source, **never from the body**. The `tests/unit/admin-client-filtra-organizacao.test.ts` lock disapproves new queries without filters.
- Schema in triple: migration in `supabase/migrations/` + idempotent appendage at the end of `supabase/baseline.sql` + line in `supabase/migrations/MANIFEST.md`.
- New or recreated function in `public` ends with `revoke execute ... from public, anon;` + `grant` only for those who need it. When recreating an existing function, repeat exactly the grants it had.
- Read baseline function by the **last** definition (`rfind`), never by the first.
- No feature names provider outside of `lib/channels/` (`pnpm lint:channels`).
- `type` is `text` + `check`, not enum.
- Without `console.log` new; use `logger`.
- Successful POST/PATCH/PUT mutation writes 1 line to `api_audit_log` via `audit()`.
- Zod on all external input.
- `pnpm test:unit` is the entire suite (no path); do not cut off the output with `tail`.
- The AI **never** responds in groups; no consumer of `message.received` can receive group message.

## Filemap

| Archive | Responsibility |
|---|---|
| `supabase/migrations/<ts>_<NNNN>_grupos_na_inbox.sql` (new) | Table, column `kind`, routing guard, group event |
| `supabase/baseline.sql` (appendix) | The same, idempotent |
| `supabase/migrations/MANIFEST.md` | Migration line |
| `tests/invariants/grupos-na-inbox.test.ts` (new) | RLS, `kind` default, group skip routing, group event |
| `lib/messaging/remetente-de-grupo.ts` (new) | Unique Zod Schema from `metadata.group_sender` |
| `lib/waha/client.ts` | `groups` tolerado e preservado; `listarGrupos`; `definirRecebimentoDeGrupos` |
| `lib/channels/types.ts`, `lib/channels/adapters/waha.ts` | `listGroups?` e `setGroupIntake?` no adapter |
| `lib/grupos/servico.ts` (new) | List and group on/off, with postcondition and audit |
| `lib/grupos/ingest.ts` (new) | Record group message accepted |
| `lib/waha/ingest.ts` | Dispatch to `lib/grupos/ingest.ts` for `@g.us` |
| `app/api/v1/channel-sessions/[id]/groups/route.ts` (novo) | GET lista, PUT liga/desliga |
| `lib/notifications/push.handler.ts` | Escuta `message.group_received` |
| `app/api/v1/contacts/_handler.ts`, `lib/campanhas/consulta-de-audiencia.ts` | Excluem `kind = 'whatsapp_group'` |
| `components/connections/GruposSheet.tsx` (new) + `ConnectionsClient.tsx` | Link groups screen |
| `components/inbox/ConversationListItem.tsx`, `MessageBubble.tsx`, `InboxFilters.tsx` | Etiqueta, remetente, filtro |
| `.changes/grupos-na-inbox.md` (new), `CLAUDE.md` (section WAHA) | Public note and doctrine |

---

### Task 0: Probe the real WAHA (before coding against it)

The format of `GET /api/{session}/groups` and the effect of `PUT /api/sessions/{name}` with
`ignore.groups` in a **running** session are not measured in this repository. The probe
measures, and the result becomes a fixture for the Task 3 tests.

**Files:**
- Create: `lib/waha/__fixtures__/grupos-noweb-2026.7.2.json`

- [ ] **Step 1: With the local environment live and the test number connected, read the API key and session name**

```bash
grep -E '^WAHA_API_KEY=' .env.local | cut -d= -f1   # só confere que existe; não imprima o valor
docker exec deskcommcrm-waha-1 sh -c 'wget -qO- --header "X-Api-Key: $WAHA_API_KEY_PLAIN" http://127.0.0.1:3000/api/sessions' | head -c 600
```

If `WAHA_API_KEY_PLAIN` does not exist in the container, use the `.env.local` text key in a shell variable without echoing it.

- [ ] **Step 2: Record the raw group list (the owner of the number must be in at least one test group)**

```bash
S=<nome-da-sessao>
node -e 'fetch(`http://127.0.0.1:3030/api/'"$S"'/groups`,{headers:{"X-Api-Key":process.env.K}}).then(r=>r.json()).then(j=>require("fs").writeFileSync("lib/waha/__fixtures__/grupos-noweb-2026.7.2.json",JSON.stringify(Array.isArray(j)?j.slice(0,3):j,null,2)))'
```

Before committing, change the real group names and participant numbers to fictitious values (`Grupo de Teste`, `5500000000000`) in the fixture. **No personal data in fixture.**

- [ ] **Step 3: Measure filter PUT in a running session**

Read `GET /api/sessions/{S}`, do `PUT /api/sessions/{S}` with `config.ignore.groups=false` preserving the rest of `config`, read again and write down: (a) does the GET reflect `false`? (b) does the status continue `WORKING` or does it require a restart? (c) does a message sent to the test group reach the webhook (`docker compose logs app | grep g.us`)? Then go back to `groups=true` and confirm via GET.

Record the three responses in the fixture header as a comment in the JSON (field `"_medido"`). Task 3 depends on them: if it requires restart, `definirRecebimentoDeGrupos` calls `startExistingSession` after the PUT.

- [ ] **Step 4: Commit**

```bash
git add lib/waha/__fixtures__/grupos-noweb-2026.7.2.json
git commit -m "test(waha): fixture medida de grupos e do filtro ignore.groups no NOWEB 2026.7.2"
```

---

### Task 1: Migration (table, `contacts.kind`, routing and event)

**Files:**
- Create: `supabase/migrations/<ts>_<NNNN>_grupos_na_inbox.sql`
- Modify: `supabase/baseline.sql` (appendix at the end)
- Modify: `supabase/migrations/MANIFEST.md`
- Test: `tests/invariants/grupos-na-inbox.test.ts`

**Interfaces:**
- Produces: table `public.channel_session_groups(id, organization_id, channel_session_id, group_chat_id, subject, enabled, enabled_at, enabled_by_user_id, contact_id, conversation_id, created_at, updated_at)`; column `public.contacts.kind text not null default 'person'` with `check (kind in ('person','whatsapp_group'))`; event `message.group_received` with the same payload as `message.received`.

- [ ] **Step 1: Choose migration number**

```bash
pnpm checar:colisao-de-migration
ls supabase/migrations/ | grep -oE '_[0-9]{4}_' | tr -d _ | sort -n | tail -1
```

Use the next free `NNNN` (as of 9/23/2026 the largest was `0387`) and a current `YYYYMMDDHHMMSS` timestamp.

- [ ] **Step 2: Write the invariant test (fail: table and column do not exist)**

```ts
// tests/invariants/grupos-na-inbox.test.ts
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import {
  seedGov,
  GOV_ORG as org,
  GOV_MANAGER as manager,
  GOV_AGENT_A as agente,
  GOV_SESSION as sessao,
} from "./gov-helpers";

const pool = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`, max: 4 });
const q = (t: string, a: unknown[] = []) => pool.query(t, a);
async function comoUsuario(user: string, text: string, args: unknown[] = []) {
  const c = await pool.connect();
  try {
    await c.query("begin"); await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, aal: "aal1" })]);
    const r = await c.query(text, args); await c.query("commit"); return r;
  } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}
const OUTRA_ORG = "dddddddd-0000-4000-8000-000000000001";
const GRUPO = "120363000000000001@g.us";

beforeAll(async () => {
  await seedGov();
  await q("insert into organizations(id,name,slug) values($1,'Outra','outra-grupos') on conflict do nothing", [OUTRA_ORG]);
});
afterAll(() => pool.end());

describe("contacts.kind", () => {
  it("contato existente e novo nascem 'person'; valor fora do vocabulário é recusado", async () => {
    const r = await q("select count(*)::int n from contacts where kind <> 'person'");
    expect(r.rows[0].n).toBe(0);
    await expect(q("update contacts set kind='outro' where organization_id=$1", [org])).rejects.toThrow(/check/i);
  });
});

describe("channel_session_groups", () => {
  it("isola por organização (RLS) e só gerente escreve", async () => {
    await q("delete from channel_session_groups where organization_id=$1", [org]);
    await comoUsuario(manager, "insert into channel_session_groups(organization_id,channel_session_id,group_chat_id,subject) values($1,$2,$3,'Teste')", [org, sessao, GRUPO]);
    await expect(
      comoUsuario(agente, "insert into channel_session_groups(organization_id,channel_session_id,group_chat_id) values($1,$2,'x@g.us')", [org, sessao]),
    ).rejects.toThrow();
    const daOutra = await comoUsuario(manager, "select count(*)::int n from channel_session_groups where organization_id=$1", [OUTRA_ORG]);
    expect(daOutra.rows[0].n).toBe(0);
    const doAgente = await comoUsuario(agente, "select count(*)::int n from channel_session_groups where organization_id=$1", [org]);
    expect(doAgente.rows[0].n).toBe(1);
  });
});

describe("conversa de grupo no banco", () => {
  async function conversaDeGrupo() {
    const c = await q(
      "insert into contacts(organization_id,name,display_name,kind,source) values($1,'Grupo Teste','Grupo Teste','whatsapp_group','whatsapp_group') returning id",
      [org],
    );
    const conv = await q(
      "insert into conversations(organization_id,contact_id,channel_session_id,channel,status,is_group,group_chat_id) values($1,$2,$3,'whatsapp','open',true,$4) returning id",
      [org, c.rows[0].id, sessao, GRUPO],
    );
    return { contato: c.rows[0].id as string, conversa: conv.rows[0].id as string };
  }

  it("conversa de grupo nova NÃO pede roteamento", async () => {
    const { conversa } = await conversaDeGrupo();
    const r = await q("select count(*)::int n from event_log where organization_id=$1 and entity_id=$2 and event_type='conversation.routing_requested'", [org, conversa]);
    expect(r.rows[0].n).toBe(0);
  });

  it("mensagem recebida em grupo emite message.group_received e nunca message.received", async () => {
    const { contato, conversa } = await conversaDeGrupo();
    const m = await q(
      "insert into messages(organization_id,conversation_id,channel_session_id,contact_id,external_id,type,direction,status,body) values($1,$2,$3,$4,$5,'text','inbound','delivered','oi') returning id",
      [org, conversa, sessao, contato, `grp-${Date.now()}`],
    );
    const tipos = await q("select event_type from event_log where organization_id=$1 and payload->>'message_id'=$2", [org, m.rows[0].id]);
    const nomes = tipos.rows.map((r) => r.event_type);
    expect(nomes).toContain("message.group_received");
    expect(nomes).not.toContain("message.received");
  });

  it("conversa individual continua emitindo message.received (controle)", async () => {
    const conv = await q("select id, contact_id from conversations where organization_id=$1 and is_group=false limit 1", [org]);
    const m = await q(
      "insert into messages(organization_id,conversation_id,channel_session_id,contact_id,external_id,type,direction,status,body) values($1,$2,$3,$4,$5,'text','inbound','delivered','oi') returning id",
      [org, conv.rows[0].id, sessao, conv.rows[0].contact_id, `ind-${Date.now()}`],
    );
    const tipos = await q("select event_type from event_log where organization_id=$1 and payload->>'message_id'=$2", [org, m.rows[0].id]);
    expect(tipos.rows.map((r) => r.event_type)).toContain("message.received");
  });
});
```

If `seedGov` does not create an individual conversation in `GOV_SESSION`, use `GOV_CONV_UNASSIGNED` in the third case, which is a seed's individual conversation.

- [ ] **Step 3: Run and watch fail**

Run: `pnpm test:db tests/invariants/grupos-na-inbox.test.ts`
Expected: FAIL (`relation "channel_session_groups" does not exist` / `column "kind" does not exist`).

- [ ] **Step 4: Escrever a migration**

Get the **current** body of the two functions by the last definition, so as not to lose anything:

```bash
python3 -c "
s=open('supabase/baseline.sql',encoding='utf-8').read()
for f in ['fn_request_channel_routing','fn_emit_message_event']:
    import re
    i=[m.start() for m in re.finditer(r'create or replace function \"?public\"?\.\"?%s\"?\s*\('%f,s,re.I)][-1]
    print(s[i:s.index('\$\$;',i)+3]); print()"
grep -nE "(revoke|grant) .*fn_emit_message_event" supabase/baseline.sql | tail -3
```

Migration content (idempotent; without `BEGIN`/`COMMIT`):

```sql
-- Grupos de WhatsApp na inbox: histórico e resposta manual, IA nunca responde.
-- Spec: docs/superpowers/specs/2026-09-23-grupos-na-inbox-design.md

-- 1. O contato que representa um grupo. Todo contato existente vira 'person' pelo default.
alter table public.contacts add column if not exists kind text not null default 'person';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'contacts_kind_check') then
    alter table public.contacts add constraint contacts_kind_check check (kind in ('person','whatsapp_group'));
  end if;
end $$;
create index if not exists idx_contacts_org_kind on public.contacts (organization_id, kind) where kind <> 'person';

-- 2. Os grupos de cada número, com a chave liga/desliga.
create table if not exists public.channel_session_groups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  channel_session_id uuid not null references public.channel_sessions(id) on delete cascade,
  group_chat_id text not null check (group_chat_id like '%@g.us'),
  subject text,
  enabled boolean not null default false,
  enabled_at timestamptz,
  enabled_by_user_id uuid references auth.users(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, channel_session_id, group_chat_id)
);
alter table public.channel_session_groups enable row level security;

drop policy if exists tenant_isolation_channel_session_groups_all on public.channel_session_groups;
drop policy if exists channel_session_groups_select on public.channel_session_groups;
drop policy if exists channel_session_groups_write on public.channel_session_groups;
create policy channel_session_groups_select on public.channel_session_groups
  for select using (organization_id in (select public.fn_user_org_ids()));
create policy tenant_isolation_channel_session_groups_all on public.channel_session_groups
  for all using (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'manager')
  ) with check (
    organization_id in (select public.fn_user_org_ids())
    and public.fn_role_at_least(organization_id, 'manager')
  );

drop trigger if exists trg_channel_session_groups_updated_at on public.channel_session_groups;
create trigger trg_channel_session_groups_updated_at
  before update on public.channel_session_groups
  for each row execute function public.fn_set_updated_at();

-- 3. Roteamento automático não atribui grupo (quebraria a visibilidade por "sem dono").
-- CORPO: copie a última definição de fn_request_channel_routing e acrescente a linha marcada.
create or replace function public.fn_request_channel_routing(p_org uuid,p_conversation uuid)
returns void language plpgsql security definer set search_path=public as $$
declare c public.conversations;
begin
 select * into c from public.conversations where organization_id=p_org and id=p_conversation;
 if not found or c.assigned_to_user_id is not null or c.status not in('open','pending','claimed','ai_handling') then return;end if;
 if c.is_group then return; end if; -- grupos: nunca roteados (migration <NNNN>)
 insert into public.event_log(organization_id,event_type,entity_kind,entity_id,payload)
 values(p_org,'conversation.routing_requested','conversation',c.id,
  jsonb_build_object('organization_id',p_org,'conversation_id',c.id,'channel_session_id',c.channel_session_id))
 on conflict(organization_id,entity_id) where event_type='conversation.routing_requested' and status in('pending','processing')
 do update set next_attempt_at=case when event_log.status='pending' then now() else event_log.next_attempt_at end;
end;
$$;
revoke all on function public.fn_request_channel_routing(uuid,uuid) from public,anon,authenticated;
grant execute on function public.fn_request_channel_routing(uuid,uuid) to service_role;

-- 4. Mensagem recebida em grupo emite message.group_received: nenhum consumidor de
-- message.received (IA, follow-up, campanhas, automações, webhooks, sentimento) a vê.
create or replace function public.fn_emit_message_event() returns trigger
language plpgsql set search_path to 'public', 'pg_temp' as $$
declare
  v_event text;
begin
  if new.direction = 'inbound' then
    if exists (select 1 from public.conversations c
               where c.id = new.conversation_id and c.organization_id = new.organization_id and c.is_group) then
      v_event := 'message.group_received';
    else
      v_event := 'message.received';
    end if;
  else
    v_event := case new.status
                 when 'sending' then 'message.sending'
                 when 'sent' then 'message.sent'
                 when 'failed' then 'message.failed'
                 else 'message.outbound'
               end;
  end if;

  perform public.fn_log_event(
    new.organization_id, v_event,
    jsonb_build_object(
      'message_id', new.id, 'conversation_id', new.conversation_id,
      'contact_id', new.contact_id, 'direction', new.direction,
      'type', new.type, 'status', new.status, 'external_id', new.external_id,
      'channel_session_id', new.channel_session_id,
      'body_preview', "left"(new.body, 280)
    )
  );
  return new;
end$$;
```

`fn_emit_message_event`'s grants: repeat **exactly** what `grep` at the beginning of this step showed. If there is no explicit grant, add `revoke execute on function public.fn_emit_message_event() from public, anon;`, because `tests/invariants/hardening-definer-varredura.test.ts` charges this.

If `grep` shows that `event_log` has a CHECK of `event_type` or a vocabulary in `lib/audit/actions.ts` or `lib/schemas/webhooks.ts`, add `message.group_received` to that vocabulary. The `tests/invariants/vocabulario-banco-x-typescript.test.ts` test points out what is missing.

- [ ] **Step 5: Copy the migration to the baseline appendix**

At the end of `supabase/baseline.sql`, a labeled block with the same content:

```sql
-- ---- grupos de WhatsApp na inbox (migration <NNNN>) ----
<conteúdo idêntico ao da migration>
```

And the line in `MANIFEST.md` ("Applied" table):

```markdown
| `<ts>` | `<NNNN>_grupos_na_inbox` | **Grupos de WhatsApp na inbox, só os escolhidos.** `channel_session_groups` (lista de permitidos por número, RLS com escrita de gerente), `contacts.kind` (`person`/`whatsapp_group`), roteamento pula grupo, e `fn_emit_message_event` emite `message.group_received` para conversa de grupo — nenhum consumidor de `message.received` vê grupo. Spec `docs/superpowers/specs/2026-09-23-grupos-na-inbox-design.md`. |
```

- [ ] **Step 6: Run and watch (install + update + invariants)**

Run: `pnpm test:db tests/invariants/grupos-na-inbox.test.ts`
Expected: PASS in all 5 cases.

Run: `pnpm test:db` (the entire suite of invariants)
Expected: no new failure, including `hardening-definer-varredura`, `apendice-do-baseline-nao-diverge-da-cadeia` and `manifest-x-migrations`.

- [ ] **Step 7: Sabotar**

Remove the line `if c.is_group then return; end if;` from the baseline appendix. Predicted: 1 red ("new group chat does NOT ask for routing"). Run, check and restore. Then change `'message.group_received'` to `'message.received'`. Predicted: 1 red. Restore.

- [ ] **Step 8: Commit**

```bash
git add supabase/migrations/*_grupos_na_inbox.sql supabase/baseline.sql supabase/migrations/MANIFEST.md tests/invariants/grupos-na-inbox.test.ts
git commit -m "feat(grupos): schema de grupos na inbox, roteamento e evento separados para grupo"
```

---

### Task 2: Group sender (single Zod schema)

**Files:**
- Create: `lib/messaging/remetente-de-grupo.ts`
- Test: `lib/messaging/remetente-de-grupo.test.ts`

**Interfaces:**
- Produces: `remetenteDeGrupoSchema` (Zod); `type RemetenteDeGrupo = { name: string | null; phone: string | null; lid: string | null }`; `lerRemetenteDeGrupo(metadata: unknown): RemetenteDeGrupo | null`; `rotuloDoRemetente(r: RemetenteDeGrupo): string`.

- [ ] **Step 1: Test**

```ts
// lib/messaging/remetente-de-grupo.test.ts
import { describe, expect, it } from "vitest";
import { lerRemetenteDeGrupo, rotuloDoRemetente } from "./remetente-de-grupo";

describe("remetente de grupo", () => {
  it("lê o remetente gravado em metadata.group_sender", () => {
    const r = lerRemetenteDeGrupo({ raw_type: "chat", group_sender: { name: "Maria", phone: "+5521999990000", lid: null } });
    expect(r).toEqual({ name: "Maria", phone: "+5521999990000", lid: null });
  });
  it("devolve null quando não é mensagem de grupo ou o formato é outro", () => {
    expect(lerRemetenteDeGrupo({ raw_type: "chat" })).toBeNull();
    expect(lerRemetenteDeGrupo({ group_sender: "Maria" })).toBeNull();
    expect(lerRemetenteDeGrupo(null)).toBeNull();
  });
  it("rótulo prefere o nome, depois o telefone, depois 'Participante'", () => {
    expect(rotuloDoRemetente({ name: "Maria", phone: "+5521999990000", lid: null })).toBe("Maria · +5521999990000");
    expect(rotuloDoRemetente({ name: null, phone: "+5521999990000", lid: null })).toBe("+5521999990000");
    expect(rotuloDoRemetente({ name: null, phone: null, lid: "123" })).toBe("Participante");
  });
});
```

- [ ] **Step 2: Run and watch fail**

Run: `pnpm exec vitest run lib/messaging/remetente-de-grupo.test.ts`
Expected: FAIL (module does not exist).

- [ ] **Step 3: Implementar**

```ts
// lib/messaging/remetente-de-grupo.ts
/**
 * Quem mandou uma mensagem num grupo de WhatsApp. Mora em `messages.metadata.group_sender`,
 * e ESTE é o único lugar que conhece esse caminho (anti-pattern nº 6: nenhuma tela lê o
 * jsonb direto). Nenhum contato é criado por participante: o remetente é só rótulo.
 */
import { z } from "zod";

export const remetenteDeGrupoSchema = z.strictObject({
  name: z.string().min(1).max(200).nullable(),
  phone: z.string().regex(/^\+\d{8,15}$/).nullable(),
  lid: z.string().regex(/^\d{5,40}$/).nullable(),
});

export type RemetenteDeGrupo = z.infer<typeof remetenteDeGrupoSchema>;

export function lerRemetenteDeGrupo(metadata: unknown): RemetenteDeGrupo | null {
  if (!metadata || typeof metadata !== "object") return null;
  const bruto = (metadata as Record<string, unknown>).group_sender;
  const r = remetenteDeGrupoSchema.safeParse(bruto);
  return r.success ? r.data : null;
}

export function rotuloDoRemetente(r: RemetenteDeGrupo): string {
  if (r.name && r.phone) return `${r.name} · ${r.phone}`;
  return r.name ?? r.phone ?? "Participante";
}
```

- [ ] **Step 4: Run and watch**

Run: `pnpm exec vitest run lib/messaging/remetente-de-grupo.test.ts`
Expected: PASS (3).

- [ ] **Step 5: Commit**

```bash
git add lib/messaging/remetente-de-grupo.ts lib/messaging/remetente-de-grupo.test.ts
git commit -m "feat(grupos): schema único do remetente de mensagem de grupo"
```

---

### Task 3: WAHA client (the `groups` filter becomes part of this feature)

**Files:**
- Modify: `lib/waha/client.ts` (`compatibleSession`, `convergirConfigDaSessao`, `createSession`; novos `listarGrupos` e `definirRecebimentoDeGrupos`)
- Test: `lib/waha/client-grupos.test.ts` (new, in local HTTP server default of `lib/waha/client.test.ts`)

**Interfaces:**
- Consumes: a fixture da Task 0.
- Produces: `WahaClient.listarGrupos(session: string): Promise<Array<{ chatId: string; subject: string | null }>>`; `WahaClient.definirRecebimentoDeGrupos(name: string, receber: boolean): Promise<boolean>` (true only if the subsequent GET confirms `ignore.groups === !receber`); `CHAVES_DO_FILTRO_FIXAS` (the keys of `CONVERSAS_IGNORADAS` minus `groups`).

- [ ] **Step 1: Testes (servidor HTTP falso)**

```ts
// lib/waha/client-grupos.test.ts
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WahaClient } from "./client";

const fixture = JSON.parse(readFileSync("lib/waha/__fixtures__/grupos-noweb-2026.7.2.json", "utf8"));
let server: Server; let base = "";
let sessao: { name: string; status: string; engine: { engine: string }; config: { ignore: Record<string, boolean>; webhooks: unknown[] } };
let putsRecebidos: unknown[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ""; req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url?.endsWith("/groups")) return res.end(JSON.stringify(fixture.grupos ?? fixture));
      if (req.url === "/api/sessions/s1" && req.method === "GET") return res.end(JSON.stringify(sessao));
      if (req.url === "/api/sessions/s1" && req.method === "PUT") {
        const j = JSON.parse(body); putsRecebidos.push(j);
        sessao = { ...sessao, config: j.config }; return res.end(JSON.stringify(sessao));
      }
      if (req.url === "/api/server/version") return res.end(JSON.stringify({ engine: "NOWEB" }));
      res.statusCode = 404; res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  putsRecebidos = [];
  sessao = { name: "s1", status: "WORKING", engine: { engine: "NOWEB" }, config: { ignore: { status: true, broadcast: true, channels: true, groups: true }, webhooks: [] } };
});

const cliente = () => new WahaClient(base, "chave-teste");

describe("grupos no cliente do WAHA", () => {
  it("lista grupos como { chatId, subject } a partir do formato real medido", async () => {
    const grupos = await cliente().listarGrupos("s1");
    expect(grupos.length).toBeGreaterThan(0);
    for (const g of grupos) {
      expect(g.chatId).toMatch(/@g\.us$/);
      expect(typeof g.subject === "string" || g.subject === null).toBe(true);
    }
  });

  it("ligar grupos grava ignore.groups=false preservando o resto do config, e confirma relendo", async () => {
    await expect(cliente().definirRecebimentoDeGrupos("s1", true)).resolves.toBe(true);
    expect(putsRecebidos).toHaveLength(1);
    expect((putsRecebidos[0] as { config: { ignore: Record<string, boolean>; webhooks: unknown } }).config).toMatchObject({
      ignore: { status: true, broadcast: true, channels: true, groups: false },
      webhooks: [],
    });
  });

  it("devolve false quando o WAHA responde 200 mas o GET não reflete a troca", async () => {
    const c = cliente();
    // o servidor falso aceita o PUT; aqui ele passa a ignorá-lo:
    sessao = { ...sessao };
    const original = sessao.config;
    const r = c.definirRecebimentoDeGrupos("s1", true);
    // devolve a config antiga no próximo GET
    setTimeout(() => (sessao = { ...sessao, config: original }), 0);
    await expect(r).resolves.toBe(false);
  });

  it("sessão com groups=false continua compatível e a convergência NÃO a reverte", async () => {
    sessao.config.ignore.groups = false;
    await cliente().convergirConfigDaSessao("s1");
    expect(putsRecebidos).toHaveLength(0);
  });

  it("a convergência ainda corrige as outras chaves e preserva groups", async () => {
    sessao.config.ignore = { status: false, broadcast: true, channels: true, groups: false };
    await cliente().convergirConfigDaSessao("s1");
    expect((putsRecebidos[0] as { config: { ignore: Record<string, boolean> } }).config.ignore).toEqual({
      status: true, broadcast: true, channels: true, groups: false,
    });
  });
});
```

The third case depends on the PUT→GET order. If it becomes unstable, change it to a `ignorarProximoPut` flag on the fake server: the PUT responds 200 without applying. The objective of the case is: **200 no effect ⇒ `false`**.

If `WahaClient`'s constructor has another signature, copy the one from `lib/waha/client.test.ts`.

- [ ] **Step 2: Run and watch fail**

Run: `pnpm exec vitest run lib/waha/client-grupos.test.ts`
Expected: FAIL (`listarGrupos is not a function`; the fourth case fails because convergence reverses `groups`).

- [ ] **Step 3: Implementar em `lib/waha/client.ts`**

1. Logo abaixo de `CONVERSAS_IGNORADAS`:

```ts
/**
 * As chaves do filtro que o CRM IMPÕE. `groups` fica de fora de propósito: desde a
 * funcionalidade de grupos na inbox, quem decide `groups` é `definirRecebimentoDeGrupos`,
 * a partir de `channel_session_groups`. Compatibilidade e convergência não a tocam.
 */
export const CHAVES_DO_FILTRO_FIXAS = Object.fromEntries(
  Object.entries(CONVERSAS_IGNORADAS).filter(([k]) => k !== "groups"),
) as Omit<typeof CONVERSAS_IGNORADAS, "groups">;
```

2. In `compatibleSession`, replace `Object.entries(CONVERSAS_IGNORADAS)` with `Object.entries(CHAVES_DO_FILTRO_FIXAS)`.

3. At `convergirConfigDaSessao`, change the assembly and check:

```ts
      const ignoreAtual = (typeof sessao.config.ignore === "object" && sessao.config.ignore !== null
        ? sessao.config.ignore
        : {}) as Record<string, unknown>;
      const groupsAtual = typeof ignoreAtual.groups === "boolean" ? ignoreAtual.groups : CONVERSAS_IGNORADAS.groups;
      const config = { ...sessao.config, ignore: { ...CHAVES_DO_FILTRO_FIXAS, groups: groupsAtual } };
      const jaConvergida = Object.entries(CHAVES_DO_FILTRO_FIXAS).every(([k, v]) => ignoreAtual[k] === v);
      if (jaConvergida) return;
```

4. In `startExistingSession` (line ~263), the expression `filtersCurrent` changes to `CHAVES_DO_FILTRO_FIXAS`.

5. `createSession` continues creating with `CONVERSAS_IGNORADAS` (`groups: true`): new number is created ignoring groups.

6. New methods:

```ts
  /** Grupos em que o número está. O formato varia por engine: `id` string ou `{ _serialized }`. */
  async listarGrupos(session: string): Promise<Array<{ chatId: string; subject: string | null }>> {
    const res = await this.fetchComTeto(`${this.baseUrl}/api/${encodeURIComponent(session)}/groups`, {
      headers: { "X-Api-Key": this.apiKey },
    });
    if (!res.ok) throw new Error(`waha_groups_${res.status}`);
    const bruto = (await res.json().catch(() => null)) as unknown;
    const lista = Array.isArray(bruto) ? bruto : bruto && typeof bruto === "object" ? Object.values(bruto) : [];
    const grupos: Array<{ chatId: string; subject: string | null }> = [];
    for (const item of lista) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const id = o.id;
      const chatId =
        typeof id === "string" ? id
        : id && typeof id === "object" && typeof (id as Record<string, unknown>)._serialized === "string"
          ? ((id as Record<string, unknown>)._serialized as string)
          : typeof o.JID === "string" ? (o.JID as string) : null;
      if (!chatId || !chatId.endsWith("@g.us")) continue;
      const subject = typeof o.subject === "string" ? o.subject : typeof o.name === "string" ? o.name : null;
      grupos.push({ chatId, subject });
    }
    return grupos;
  }

  /**
   * Liga ou desliga o recebimento de grupos NESTA sessão. Só devolve `true` quando o GET
   * seguinte confirma a troca: o WAHA já respondeu 200 para operação que não aconteceu
   * (medido na issue melgarafael/DeskcommCRM#1428).
   */
  async definirRecebimentoDeGrupos(name: string, receber: boolean): Promise<boolean> {
    const url = `${this.baseUrl}/api/sessions/${encodeURIComponent(name)}`;
    const ler = async () => {
      const r = await this.fetchComTeto(url, { headers: { "X-Api-Key": this.apiKey } });
      if (!r.ok) return null;
      const p = sessionSnapshotSchema.safeParse(await r.json().catch(() => null));
      return p.success && p.data.name === name ? p.data : null;
    };
    const atual = await ler();
    if (!atual?.config) return false;
    const ignore = {
      ...((typeof atual.config.ignore === "object" && atual.config.ignore) || {}),
      ...CHAVES_DO_FILTRO_FIXAS,
      groups: !receber,
    };
    const put = await this.fetchComTeto(url, {
      method: "PUT",
      headers: { "X-Api-Key": this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ name, config: { ...atual.config, ignore } }),
    });
    if (!put.ok) return false;
    // Se a Task 0 mediu que o NOWEB só aplica o filtro depois de reiniciar, chame aqui
    // `await this.startExistingSession(name)` antes de reler.
    const depois = await ler();
    const g = depois?.config && typeof depois.config.ignore === "object" && depois.config.ignore
      ? (depois.config.ignore as Record<string, unknown>).groups
      : undefined;
    return g === !receber;
  }
```

- [ ] **Step 4: Run the client's new and old tests**

Run: `pnpm exec vitest run lib/waha/client-grupos.test.ts lib/waha/client.test.ts`
Expected: PASS on all. If some old case of `client.test.ts` required `groups:false` to be incompatible (line ~346, "explicit filter incompatible"), **update that case**: it measures the behavior that this task changes on purpose. Explain in the commit.

- [ ] **Step 5: Sabotar**

Return `compatibleSession` to `CONVERSAS_IGNORADAS`. Predicted: red in case "session with groups=false is still supported". Restore.

- [ ] **Step 6: Commit**

```bash
git add lib/waha/client.ts lib/waha/client-grupos.test.ts lib/waha/client.test.ts
git commit -m "feat(grupos): o filtro de grupos do WAHA passa a ser decidido pela funcionalidade de grupos"
```

---

### Task 4: Channel adapter (the port without provider name)

**Files:**
- Modify: `lib/channels/types.ts` (interface `ChannelAdapter`)
- Modify: `lib/channels/adapters/waha.ts`
- Test: `lib/channels/adapters/waha-grupos.test.ts`

**Interfaces:**
- Consumes: `WahaClient.listarGrupos`, `WahaClient.definirRecebimentoDeGrupos` (Task 3).
- Produces: `interface ChannelGroup { chatId: string; subject: string | null }`; `ChannelAdapter.listGroups?(input: { sessionRef: string }): Promise<ChannelGroup[]>`; `ChannelAdapter.setGroupIntake?(input: { sessionRef: string; receive: boolean }): Promise<boolean>`.

- [ ] **Step 1: Test**

```ts
// lib/channels/adapters/waha-grupos.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const listarGrupos = vi.fn();
const definirRecebimentoDeGrupos = vi.fn();
vi.mock("@/lib/waha/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/waha/client")>()),
  getWahaClient: () => ({ listarGrupos, definirRecebimentoDeGrupos }),
}));

import { wahaAdapter } from "./waha";

beforeEach(() => { listarGrupos.mockReset(); definirRecebimentoDeGrupos.mockReset(); });

describe("adapter: grupos", () => {
  it("lista grupos pela sessão", async () => {
    listarGrupos.mockResolvedValue([{ chatId: "1@g.us", subject: "A" }]);
    await expect(wahaAdapter.listGroups!({ sessionRef: "s1" })).resolves.toEqual([{ chatId: "1@g.us", subject: "A" }]);
    expect(listarGrupos).toHaveBeenCalledWith("s1");
  });
  it("repassa a pós-condição do liga/desliga", async () => {
    definirRecebimentoDeGrupos.mockResolvedValue(false);
    await expect(wahaAdapter.setGroupIntake!({ sessionRef: "s1", receive: true })).resolves.toBe(false);
    expect(definirRecebimentoDeGrupos).toHaveBeenCalledWith("s1", true);
  });
});
```

- [ ] **Step 2: Run and watch fail**

Run: `pnpm exec vitest run lib/channels/adapters/waha-grupos.test.ts`
Expected: FAIL (`listGroups` undefined).

- [ ] **Step 3: Implementar**

At `lib/channels/types.ts`, close to `ChannelAdapter`:

```ts
/** Um grupo em que o número está. Só canais com capacidade `groups` diferente de "none". */
export interface ChannelGroup {
  chatId: string;
  subject: string | null;
}
```

Inside `interface ChannelAdapter`:

```ts
  /** Grupos do número. Ausente = o canal não lista grupos. */
  listGroups?(input: { sessionRef: string }): Promise<ChannelGroup[]>;
  /** Liga/desliga o recebimento de grupos na sessão; `true` só com a troca confirmada. */
  setGroupIntake?(input: { sessionRef: string; receive: boolean }): Promise<boolean>;
```

In `lib/channels/adapters/waha.ts`, inside `wahaAdapter` (use the same way of getting the client as neighboring methods, like `resolveRegisteredPhone`):

```ts
  async listGroups(input: { sessionRef: string }) {
    const client = getWahaClient();
    if (!client) throw new Error("waha_not_configured");
    return client.listarGrupos(input.sessionRef);
  },
  async setGroupIntake(input: { sessionRef: string; receive: boolean }) {
    const client = getWahaClient();
    if (!client) return false;
    return client.definirRecebimentoDeGrupos(input.sessionRef, input.receive);
  },
```

- [ ] **Step 4: Run test and channel fence**

Run: `pnpm exec vitest run lib/channels/adapters/waha-grupos.test.ts && pnpm lint:channels`
Expected: PASS; `lint-channels: ok`.

- [ ] **Step 5: Commit**

```bash
git add lib/channels/types.ts lib/channels/adapters/waha.ts lib/channels/adapters/waha-grupos.test.ts
git commit -m "feat(grupos): listar grupos e ligar recebimento pela porta do adapter de canal"
```

---

### Task 5: Group service (list, on, off)

**Files:**
- Create: `lib/grupos/servico.ts`
- Test: `lib/grupos/servico.test.ts`

**Interfaces:**
- Consumes: `ChannelAdapter.listGroups`, `ChannelAdapter.setGroupIntake` (Task 4).
- Produces:
  - `interface GrupoDoNumero { chatId: string; subject: string | null; enabled: boolean; enabledAt: string | null }`
  - `interface DepsDeGrupos { db: GruposDb; listGroups(provider: ChannelProvider, sessionRef: string): Promise<ChannelGroup[]>; setGroupIntake(provider: ChannelProvider, sessionRef: string, receive: boolean): Promise<boolean>; audit(entry: { action: string; organizationId: string; actorUserId: string; resourceId: string; requestId: string; metadata: Record<string, unknown> }): Promise<void>; agora(): Date }`
  - `interface GruposDb { lerSessao(org: string, sessionId: string): Promise<{ provider: ChannelProvider; sessionRef: string; groupsCapability: "full" | "limited" | "none" } | null>; listarLinhas(org: string, sessionId: string): Promise<Array<{ group_chat_id: string; subject: string | null; enabled: boolean; enabled_at: string | null }>>; contarLigados(org: string, sessionId: string): Promise<number>; gravarLinha(org: string, sessionId: string, row: { group_chat_id: string; subject: string | null; enabled: boolean; enabled_at: string | null; enabled_by_user_id: string | null }): Promise<{ id: string }> }`
  - `listarGruposDoNumero(deps, { organizationId, channelSessionId }): Promise<GrupoDoNumero[]>`
  - `alternarGrupo(deps, { organizationId, channelSessionId, groupChatId, subject, ligar, actorUserId, requestId }): Promise<{ enabled: boolean }>`
  - `class GrupoError extends Error { code: "sessao_nao_encontrada" | "canal_sem_grupos" | "filtro_nao_confirmado" }`
  - `criarDepsDeGrupos(admin: SupabaseClient): DepsDeGrupos` (real implementation, with `organization_id` in every query)

- [ ] **Step 1: Test with fakes**

```ts
// lib/grupos/servico.test.ts
import { describe, expect, it, vi } from "vitest";
import { CHANNEL_PROVIDER_WAHA } from "@/lib/channels/capabilities";
import { alternarGrupo, GrupoError, listarGruposDoNumero, type DepsDeGrupos } from "./servico";

const ORG = "11111111-1111-4111-8111-111111111111";
const SESS = "22222222-2222-4222-8222-222222222222";
const G1 = "1@g.us"; const G2 = "2@g.us";

function deps(opts: { ligados?: string[]; capability?: "full" | "none"; confirma?: boolean } = {}) {
  const linhas = new Map<string, { group_chat_id: string; subject: string | null; enabled: boolean; enabled_at: string | null }>();
  for (const g of opts.ligados ?? []) linhas.set(g, { group_chat_id: g, subject: null, enabled: true, enabled_at: "2026-09-23T00:00:00.000Z" });
  const d: DepsDeGrupos & { setGroupIntake: ReturnType<typeof vi.fn>; audit: ReturnType<typeof vi.fn> } = {
    db: {
      lerSessao: vi.fn(async () => ({ provider: CHANNEL_PROVIDER_WAHA, sessionRef: "s1", groupsCapability: opts.capability ?? "full" })),
      listarLinhas: vi.fn(async () => [...linhas.values()]),
      contarLigados: vi.fn(async () => [...linhas.values()].filter((l) => l.enabled).length),
      gravarLinha: vi.fn(async (_o, _s, row) => { linhas.set(row.group_chat_id, row); return { id: "row-" + row.group_chat_id }; }),
    },
    listGroups: vi.fn(async () => [{ chatId: G1, subject: "Cliente A" }, { chatId: G2, subject: "Família" }]),
    setGroupIntake: vi.fn(async () => opts.confirma ?? true),
    audit: vi.fn(async () => {}),
    agora: () => new Date("2026-09-23T12:00:00.000Z"),
  };
  return d;
}
const base = { organizationId: ORG, channelSessionId: SESS, subject: "Cliente A", actorUserId: "u1", requestId: "r1" };

describe("listarGruposDoNumero", () => {
  it("junta a lista do WhatsApp com o estado gravado; o padrão é desligado", async () => {
    const r = await listarGruposDoNumero(deps({ ligados: [G1] }), { organizationId: ORG, channelSessionId: SESS });
    expect(r).toEqual([
      { chatId: G1, subject: "Cliente A", enabled: true, enabledAt: "2026-09-23T00:00:00.000Z" },
      { chatId: G2, subject: "Família", enabled: false, enabledAt: null },
    ]);
  });
  it("canal sem capacidade de grupos é recusado", async () => {
    await expect(listarGruposDoNumero(deps({ capability: "none" }), { organizationId: ORG, channelSessionId: SESS }))
      .rejects.toMatchObject({ code: "canal_sem_grupos" });
  });
});

describe("alternarGrupo", () => {
  it("ligar o PRIMEIRO grupo liga o recebimento no WhatsApp, grava e audita", async () => {
    const d = deps();
    await expect(alternarGrupo(d, { ...base, groupChatId: G1, ligar: true })).resolves.toEqual({ enabled: true });
    expect(d.setGroupIntake).toHaveBeenCalledWith(expect.anything(), "s1", true);
    expect(d.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "channel.group_enabled", organizationId: ORG, actorUserId: "u1" }));
  });
  it("ligar um SEGUNDO grupo não mexe no filtro", async () => {
    const d = deps({ ligados: [G2] });
    await alternarGrupo(d, { ...base, groupChatId: G1, ligar: true });
    expect(d.setGroupIntake).not.toHaveBeenCalled();
  });
  it("desligar o ÚLTIMO grupo volta a ignorar grupos", async () => {
    const d = deps({ ligados: [G1] });
    await expect(alternarGrupo(d, { ...base, groupChatId: G1, ligar: false })).resolves.toEqual({ enabled: false });
    expect(d.setGroupIntake).toHaveBeenCalledWith(expect.anything(), "s1", false);
    expect(d.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "channel.group_disabled" }));
  });
  it("sem confirmação do WhatsApp, o grupo NÃO fica ligado e nada é gravado", async () => {
    const d = deps({ confirma: false });
    await expect(alternarGrupo(d, { ...base, groupChatId: G1, ligar: true })).rejects.toBeInstanceOf(GrupoError);
    expect(d.db.gravarLinha).not.toHaveBeenCalled();
    expect(d.audit).not.toHaveBeenCalled();
  });
  it("id que não é de grupo é recusado antes de qualquer efeito", async () => {
    const d = deps();
    await expect(alternarGrupo(d, { ...base, groupChatId: "5521999990000@c.us", ligar: true })).rejects.toThrow();
    expect(d.setGroupIntake).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run and watch fail**

Run: `pnpm exec vitest run lib/grupos/servico.test.ts`
Expected: FAIL (module does not exist).

- [ ] **Step 3: Implementar**

```ts
// lib/grupos/servico.ts
/**
 * Grupos de WhatsApp na inbox: qual grupo de cada número entra no CRM.
 * Spec: docs/superpowers/specs/2026-09-23-grupos-na-inbox-design.md
 *
 * O filtro do WhatsApp é tudo ou nada por número: ligar o PRIMEIRO grupo passa a receber
 * todos (e a entrada descarta os não escolhidos); desligar o ÚLTIMO volta a ignorar. A troca
 * do filtro precisa ser CONFIRMADA antes de gravar "ligado": nunca fica ligado sem estar.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { audit as auditReal } from "@/lib/audit";
import { capabilitiesOf } from "@/lib/channels/capabilities";
import { getAdapter } from "@/lib/channels";
import { resolveSessionRef, CHANNEL_SESSION_REF_COLUMNS, type ChannelSessionRef } from "@/lib/channels/session-ref";
import type { ChannelGroup, ChannelProvider } from "@/lib/channels/types";

export class GrupoError extends Error {
  constructor(public readonly code: "sessao_nao_encontrada" | "canal_sem_grupos" | "filtro_nao_confirmado") {
    super(code);
    this.name = "GrupoError";
  }
}

const chatIdDeGrupo = z.string().regex(/^[\d-]+@g\.us$/);

export interface GrupoDoNumero { chatId: string; subject: string | null; enabled: boolean; enabledAt: string | null }

interface LinhaDeGrupo { group_chat_id: string; subject: string | null; enabled: boolean; enabled_at: string | null }

export interface GruposDb {
  lerSessao(org: string, sessionId: string): Promise<{ provider: ChannelProvider; sessionRef: string; groupsCapability: "full" | "limited" | "none" } | null>;
  listarLinhas(org: string, sessionId: string): Promise<LinhaDeGrupo[]>;
  contarLigados(org: string, sessionId: string): Promise<number>;
  gravarLinha(org: string, sessionId: string, row: LinhaDeGrupo & { enabled_by_user_id: string | null }): Promise<{ id: string }>;
}

export interface DepsDeGrupos {
  db: GruposDb;
  listGroups(provider: ChannelProvider, sessionRef: string): Promise<ChannelGroup[]>;
  setGroupIntake(provider: ChannelProvider, sessionRef: string, receive: boolean): Promise<boolean>;
  audit(entry: { action: string; organizationId: string; actorUserId: string; resourceId: string; requestId: string; metadata: Record<string, unknown> }): Promise<void>;
  agora(): Date;
}

async function sessaoComGrupos(deps: DepsDeGrupos, org: string, sessionId: string) {
  const s = await deps.db.lerSessao(org, sessionId);
  if (!s) throw new GrupoError("sessao_nao_encontrada");
  if (s.groupsCapability === "none") throw new GrupoError("canal_sem_grupos");
  return s;
}

export async function listarGruposDoNumero(
  deps: DepsDeGrupos,
  e: { organizationId: string; channelSessionId: string },
): Promise<GrupoDoNumero[]> {
  const s = await sessaoComGrupos(deps, e.organizationId, e.channelSessionId);
  const [doCanal, gravados] = await Promise.all([deps.listGroups(s.provider, s.sessionRef), deps.db.listarLinhas(e.organizationId, e.channelSessionId)]);
  const porId = new Map(gravados.map((l) => [l.group_chat_id, l]));
  return doCanal.map((g) => {
    const l = porId.get(g.chatId);
    return { chatId: g.chatId, subject: g.subject ?? l?.subject ?? null, enabled: l?.enabled ?? false, enabledAt: l?.enabled_at ?? null };
  });
}

export async function alternarGrupo(
  deps: DepsDeGrupos,
  e: { organizationId: string; channelSessionId: string; groupChatId: string; subject: string | null; ligar: boolean; actorUserId: string; requestId: string },
): Promise<{ enabled: boolean }> {
  chatIdDeGrupo.parse(e.groupChatId);
  const s = await sessaoComGrupos(deps, e.organizationId, e.channelSessionId);
  const ligados = await deps.db.contarLigados(e.organizationId, e.channelSessionId);
  const precisaTrocarFiltro = e.ligar ? ligados === 0 : ligados === 1;
  if (precisaTrocarFiltro) {
    const confirmou = await deps.setGroupIntake(s.provider, s.sessionRef, e.ligar);
    if (!confirmou) throw new GrupoError("filtro_nao_confirmado");
  }
  const agora = deps.agora().toISOString();
  const row = await deps.db.gravarLinha(e.organizationId, e.channelSessionId, {
    group_chat_id: e.groupChatId,
    subject: e.subject,
    enabled: e.ligar,
    enabled_at: e.ligar ? agora : null,
    enabled_by_user_id: e.ligar ? e.actorUserId : null,
  });
  await deps.audit({
    action: e.ligar ? "channel.group_enabled" : "channel.group_disabled",
    organizationId: e.organizationId,
    actorUserId: e.actorUserId,
    resourceId: row.id,
    requestId: e.requestId,
    metadata: { channel_session_id: e.channelSessionId, group_chat_id: e.groupChatId, filtro_trocado: precisaTrocarFiltro },
  });
  return { enabled: e.ligar };
}

/** Dependências reais. `admin` é service role: TODA consulta filtra `organization_id`. */
export function criarDepsDeGrupos(admin: SupabaseClient): DepsDeGrupos {
  return {
    db: {
      async lerSessao(org, sessionId) {
        const { data } = await admin
          .from("channel_sessions")
          .select(`id, ${CHANNEL_SESSION_REF_COLUMNS}`)
          .eq("organization_id", org)
          .eq("id", sessionId)
          .maybeSingle();
        if (!data) return null;
        const ref = data as unknown as ChannelSessionRef & { provider: ChannelProvider };
        return { provider: ref.provider, sessionRef: resolveSessionRef(ref), groupsCapability: capabilitiesOf(ref.provider).groups };
      },
      async listarLinhas(org, sessionId) {
        const { data } = await admin
          .from("channel_session_groups")
          .select("group_chat_id, subject, enabled, enabled_at")
          .eq("organization_id", org)
          .eq("channel_session_id", sessionId);
        return (data ?? []) as LinhaDeGrupo[];
      },
      async contarLigados(org, sessionId) {
        const { count } = await admin
          .from("channel_session_groups")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", org)
          .eq("channel_session_id", sessionId)
          .eq("enabled", true);
        return count ?? 0;
      },
      async gravarLinha(org, sessionId, row) {
        const { data, error } = await admin
          .from("channel_session_groups")
          .upsert({ organization_id: org, channel_session_id: sessionId, ...row }, { onConflict: "organization_id,channel_session_id,group_chat_id" })
          .select("id")
          .single();
        if (error) throw error;
        return data as { id: string };
      },
    },
    async listGroups(provider, sessionRef) {
      const adapter = getAdapter(provider);
      if (!adapter.listGroups) throw new GrupoError("canal_sem_grupos");
      return adapter.listGroups({ sessionRef });
    },
    async setGroupIntake(provider, sessionRef, receive) {
      const adapter = getAdapter(provider);
      return adapter.setGroupIntake ? adapter.setGroupIntake({ sessionRef, receive }) : false;
    },
    async audit(entry) {
      await auditReal({
        action: entry.action,
        organizationId: entry.organizationId,
        resourceType: "channel_session_group",
        resourceId: entry.resourceId,
        requestId: entry.requestId,
        metadata: { ...entry.metadata, actor_user_id: entry.actorUserId },
      } as Parameters<typeof auditReal>[0]);
    },
    agora: () => new Date(),
  };
}
```

The provider comes from the **own session** (`lerSessao`), and the adapter is resolved by it, without naming a provider outside of `lib/channels/`. If `getAdapter` has another name in `lib/channels/index.ts`, use the real name.

Also check the form of `audit()` in `lib/audit/index.ts` (the actor field can be `actor`/`actorUserId`) and the name of the actions in `lib/audit/actions.ts`. If there is a closed list of actions, add `channel.group_enabled` and `channel.group_disabled`.

- [ ] **Step 4: Run test and fences**

Run: `pnpm exec vitest run lib/grupos/servico.test.ts tests/unit/admin-client-filtra-organizacao.test.ts && pnpm lint:channels`
Expected: PASS; no new unfiltered queries; `lint-channels: ok`.

- [ ] **Step 5: Sabotar**

Replace `ligados === 0` with `true`. Predicted: red in "connecting a SECOND group does not affect the filter". Restore.

- [ ] **Step 6: Commit**

```bash
git add lib/grupos/servico.ts lib/grupos/servico.test.ts lib/audit/actions.ts
git commit -m "feat(grupos): serviço que lista e liga/desliga grupos com a troca do filtro confirmada"
```

---

### Task 6: Rota `GET/PUT /api/v1/channel-sessions/[id]/groups`

**Files:**
- Create: `app/api/v1/channel-sessions/[id]/groups/route.ts`
- Create: `lib/auth/public-paths.ts` only if the pattern requires it (does not require it: the route is session, with cookie)
- Test: `app/api/v1/channel-sessions/[id]/groups/route.test.ts`

**Interfaces:**
- Consumes: `listarGruposDoNumero`, `alternarGrupo`, `GrupoError`, `criarDepsDeGrupos` (Task 5).
- Produces: `GET → 200 { data: GrupoDoNumero[] }`; `PUT body { group_chat_id: string, subject?: string|null, enabled: boolean } → 200 { data: { enabled } }`; errors `403 forbidden` (role < manager), `404 not_found` (session), `409 canal_sem_grupos`, `502 filtro_nao_confirmado`.

- [ ] **Step 1: Test**

```ts
// app/api/v1/channel-sessions/[id]/groups/route.test.ts
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/grupos/servico", async (orig) => ({
  ...(await orig<typeof import("@/lib/grupos/servico")>()),
  criarDepsDeGrupos: vi.fn(() => ({})),
  listarGruposDoNumero: vi.fn(),
  alternarGrupo: vi.fn(),
}));

import { requireRole } from "@/lib/auth/require-role";
import { alternarGrupo, GrupoError, listarGruposDoNumero } from "@/lib/grupos/servico";
import { GET, PUT } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const SESS = "22222222-2222-4222-8222-222222222222";
const ctx = { params: Promise.resolve({ id: SESS }) };
const autorizado = () =>
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: { id: "u1" }, org: { orgId: ORG, role: "manager" } } as never);

beforeEach(() => vi.clearAllMocks());

describe("grupos do número", () => {
  it("atendente não liga grupo (a rota exige gerente)", async () => {
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) } as never);
    const res = await PUT(new NextRequest("http://x", { method: "PUT", body: JSON.stringify({ group_chat_id: "1@g.us", enabled: true }) }), ctx);
    expect(res.status).toBe(403);
    expect(requireRole).toHaveBeenCalledWith("manager", expect.anything());
    expect(alternarGrupo).not.toHaveBeenCalled();
  });
  it("lista os grupos com a organização da sessão, nunca do body", async () => {
    autorizado();
    vi.mocked(listarGruposDoNumero).mockResolvedValue([{ chatId: "1@g.us", subject: "A", enabled: false, enabledAt: null }]);
    const res = await GET(new NextRequest("http://x"), ctx);
    expect(res.status).toBe(200);
    expect(listarGruposDoNumero).toHaveBeenCalledWith(expect.anything(), { organizationId: ORG, channelSessionId: SESS });
  });
  it("liga um grupo", async () => {
    autorizado();
    vi.mocked(alternarGrupo).mockResolvedValue({ enabled: true });
    const res = await PUT(new NextRequest("http://x", { method: "PUT", body: JSON.stringify({ group_chat_id: "1@g.us", subject: "A", enabled: true, organization_id: "outra" }) }), ctx);
    expect(res.status).toBe(200);
    expect(alternarGrupo).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ organizationId: ORG, groupChatId: "1@g.us", ligar: true, actorUserId: "u1" }));
  });
  it("filtro não confirmado vira 502 e o grupo não fica ligado", async () => {
    autorizado();
    vi.mocked(alternarGrupo).mockRejectedValue(new GrupoError("filtro_nao_confirmado"));
    const res = await PUT(new NextRequest("http://x", { method: "PUT", body: JSON.stringify({ group_chat_id: "1@g.us", enabled: true }) }), ctx);
    expect(res.status).toBe(502);
  });
  it("body inválido é 400", async () => {
    autorizado();
    const res = await PUT(new NextRequest("http://x", { method: "PUT", body: JSON.stringify({ group_chat_id: "5568@c.us", enabled: "sim" }) }), ctx);
    expect(res.status).toBe(400);
  });
});
```

- [ ] **Step 2: Run and watch fail**

Run: `pnpm exec vitest run "app/api/v1/channel-sessions/[id]/groups/route.test.ts"`
Expected: FAIL (route does not exist).

- [ ] **Step 3: Implement** (copy the usage of `requireRole`, `requireSupportWrite` and `fail/ok` from `app/api/v1/channel-sessions/[id]/route.ts`; the exact return of `requireRole` is in `lib/auth/require-role.ts`)

```ts
// app/api/v1/channel-sessions/[id]/groups/route.ts
/**
 * GET/PUT /api/v1/channel-sessions/[id]/groups — os grupos do número e a chave de cada um.
 * Só gerente ou administrador. A organização vem da sessão autenticada, nunca do body.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { alternarGrupo, criarDepsDeGrupos, GrupoError, listarGruposDoNumero } from "@/lib/grupos/servico";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();
const corpoSchema = z.object({
  group_chat_id: z.string().regex(/^[\d-]+@g\.us$/),
  subject: z.string().max(200).nullable().optional(),
  enabled: z.boolean(),
});

const STATUS: Record<GrupoError["code"], number> = {
  sessao_nao_encontrada: 404,
  canal_sem_grupos: 409,
  filtro_nao_confirmado: 502,
};

function falhaDeGrupo(err: unknown, requestId: string): Response {
  if (err instanceof GrupoError) return fail(err.code, err.code, STATUS[err.code], { requestId });
  throw err;
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "channel_session_groups" });
  if (!authz.ok) return authz.response;
  const id = idSchema.safeParse((await ctx.params).id);
  if (!id.success) return fail("validation_error", "id inválido", 400, { requestId });
  try {
    const grupos = await listarGruposDoNumero(criarDepsDeGrupos(createAdminClient()), {
      organizationId: authz.org.orgId,
      channelSessionId: id.data,
    });
    return ok(grupos, { requestId });
  } catch (err) {
    return falhaDeGrupo(err, requestId);
  }
}

export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "channel_session_groups" });
  if (!authz.ok) return authz.response;
  const id = idSchema.safeParse((await ctx.params).id);
  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!id.success || !corpo.success) return fail("validation_error", "dados inválidos", 400, { requestId });
  try {
    const r = await alternarGrupo(criarDepsDeGrupos(createAdminClient()), {
      organizationId: authz.org.orgId,
      channelSessionId: id.data,
      groupChatId: corpo.data.group_chat_id,
      subject: corpo.data.subject ?? null,
      ligar: corpo.data.enabled,
      actorUserId: authz.user.id,
      requestId,
    });
    return ok(r, { requestId });
  } catch (err) {
    return falhaDeGrupo(err, requestId);
  }
}
```

Set `authz.org.orgId` and `authz.user.id` to the real names of `requireRole` return. The test uses the same names; change the two together.

- [ ] **Step 4: Run test, route and navigation fences**

Run: `pnpm exec vitest run "app/api/v1/channel-sessions/[id]/groups/route.test.ts" tests/unit/admin-client-filtra-organizacao.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add "app/api/v1/channel-sessions/[id]/groups"
git commit -m "feat(grupos): rota para listar e ligar/desligar grupos do número (gerente+)"
```

---

### Task 7: Group Message Entry

**Files:**
- Create: `lib/grupos/ingest.ts`
- Modify: `lib/waha/ingest.ts` (`handleInbound` line ~597 and `handleOutboundFromUserPhone` line ~817: the group `return` becomes a deviation)
- Test: `lib/grupos/ingest.test.ts`

**Interfaces:**
- Consumes: `remetenteDeGrupoSchema` (Task 2); table and columns from Task 1.
- Produces: `gravarMensagemDeGrupo(db: IngestDeGrupoDb, e: EntradaDeGrupo): Promise<"gravada" | "grupo_desligado" | "duplicada" | "vazia">`, onde
  - `interface EntradaDeGrupo { organizationId: string; channelSessionId: string; groupChatId: string; direction: "inbound" | "outbound"; externalId: string; type: string; body: string | null; mediaUrl: string | null; mediaMime: string | null; sentAt: string; remetente: RemetenteDeGrupo | null; rawType: string | null }`
  - `interface IngestDeGrupoDb { grupoLigado(org, session, chatId): Promise<{ id: string; subject: string | null; contactId: string | null; conversationId: string | null } | null>; criarContatoDoGrupo(org, chatId, subject): Promise<string>; criarConversaDoGrupo(org, session, contactId, chatId): Promise<string>; vincular(org, grupoId, contactId, conversationId): Promise<void>; inserirMensagem(row: Record<string, unknown>): Promise<"ok" | "duplicada">; marcarConversa(org, conversationId, preview: string | null, quando: string): Promise<void> }`
  - `criarIngestDeGrupoDb(admin: SupabaseClient): IngestDeGrupoDb`

- [ ] **Step 1: Test**

```ts
// lib/grupos/ingest.test.ts
import { describe, expect, it, vi } from "vitest";
import { gravarMensagemDeGrupo, type EntradaDeGrupo, type IngestDeGrupoDb } from "./ingest";

const ORG = "11111111-1111-4111-8111-111111111111";
const SESS = "22222222-2222-4222-8222-222222222222";
const entrada = (o: Partial<EntradaDeGrupo> = {}): EntradaDeGrupo => ({
  organizationId: ORG, channelSessionId: SESS, groupChatId: "1@g.us", direction: "inbound",
  externalId: "ext-1", type: "text", body: "oi", mediaUrl: null, mediaMime: null,
  sentAt: "2026-09-23T12:00:00.000Z", remetente: { name: "Maria", phone: "+5521999990000", lid: null }, rawType: "chat", ...o,
});
function db(grupo: Awaited<ReturnType<IngestDeGrupoDb["grupoLigado"]>>, dup = false) {
  return {
    grupoLigado: vi.fn(async () => grupo),
    criarContatoDoGrupo: vi.fn(async () => "contato-g"),
    criarConversaDoGrupo: vi.fn(async () => "conversa-g"),
    vincular: vi.fn(async () => {}),
    inserirMensagem: vi.fn(async () => (dup ? "duplicada" : "ok") as "ok" | "duplicada"),
    marcarConversa: vi.fn(async () => {}),
  } satisfies IngestDeGrupoDb;
}

describe("gravarMensagemDeGrupo", () => {
  it("grupo desligado: descarta sem gravar nada", async () => {
    const d = db(null);
    await expect(gravarMensagemDeGrupo(d, entrada())).resolves.toBe("grupo_desligado");
    expect(d.inserirMensagem).not.toHaveBeenCalled();
    expect(d.criarContatoDoGrupo).not.toHaveBeenCalled();
  });
  it("primeira mensagem de um grupo ligado cria contato e conversa do grupo e grava com o remetente", async () => {
    const d = db({ id: "g1", subject: "Cliente A", contactId: null, conversationId: null });
    await expect(gravarMensagemDeGrupo(d, entrada())).resolves.toBe("gravada");
    expect(d.criarContatoDoGrupo).toHaveBeenCalledWith(ORG, "1@g.us", "Cliente A");
    expect(d.criarConversaDoGrupo).toHaveBeenCalledWith(ORG, SESS, "contato-g", "1@g.us");
    expect(d.vincular).toHaveBeenCalledWith(ORG, "g1", "contato-g", "conversa-g");
    const row = d.inserirMensagem.mock.calls[0]![0];
    expect(row).toMatchObject({
      organization_id: ORG, conversation_id: "conversa-g", contact_id: "contato-g", direction: "inbound", external_id: "ext-1",
      metadata: { raw_type: "chat", group_sender: { name: "Maria", phone: "+5521999990000", lid: null } },
    });
  });
  it("grupo já vinculado reaproveita contato e conversa", async () => {
    const d = db({ id: "g1", subject: "A", contactId: "c", conversationId: "v" });
    await gravarMensagemDeGrupo(d, entrada());
    expect(d.criarContatoDoGrupo).not.toHaveBeenCalled();
    expect(d.inserirMensagem.mock.calls[0]![0]).toMatchObject({ conversation_id: "v", contact_id: "c" });
  });
  it("mensagem repetida (mesmo external_id) não duplica", async () => {
    const d = db({ id: "g1", subject: "A", contactId: "c", conversationId: "v" }, true);
    await expect(gravarMensagemDeGrupo(d, entrada())).resolves.toBe("duplicada");
    expect(d.marcarConversa).not.toHaveBeenCalled();
  });
  it("mensagem enviada do celular entra como outbound, sem remetente", async () => {
    const d = db({ id: "g1", subject: "A", contactId: "c", conversationId: "v" });
    await gravarMensagemDeGrupo(d, entrada({ direction: "outbound", remetente: null }));
    expect(d.inserirMensagem.mock.calls[0]![0]).toMatchObject({ direction: "outbound", sent_via: "external_device" });
    expect((d.inserirMensagem.mock.calls[0]![0].metadata as Record<string, unknown>).group_sender).toBeUndefined();
  });
  it("mensagem sem texto e sem mídia é ignorada", async () => {
    const d = db({ id: "g1", subject: "A", contactId: "c", conversationId: "v" });
    await expect(gravarMensagemDeGrupo(d, entrada({ body: null }))).resolves.toBe("vazia");
  });
});
```

- [ ] **Step 2: Run and watch fail**

Run: `pnpm exec vitest run lib/grupos/ingest.test.ts`
Expected: FAIL (module does not exist).

- [ ] **Step 3: Implementar `lib/grupos/ingest.ts`**

```ts
// lib/grupos/ingest.ts
/**
 * Mensagem de um grupo LIGADO entra na inbox. Grupo desligado é descartado, como sempre foi.
 *
 * O que esta entrada NÃO faz, de propósito: `aplicarEfeitosPosEntrada` (opt-out, lead,
 * atribuição), `acelerarPipelineDeEventos` e o audit `message.received`. O banco emite
 * `message.group_received` para conversa de grupo (migration grupos_na_inbox), e nenhum
 * consumidor de `message.received` — IA, follow-up, campanhas, automações — a vê.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { remetenteDeGrupoSchema, type RemetenteDeGrupo } from "@/lib/messaging/remetente-de-grupo";

export interface EntradaDeGrupo {
  organizationId: string; channelSessionId: string; groupChatId: string;
  direction: "inbound" | "outbound"; externalId: string; type: string;
  body: string | null; mediaUrl: string | null; mediaMime: string | null;
  sentAt: string; remetente: RemetenteDeGrupo | null; rawType: string | null;
}

export interface IngestDeGrupoDb {
  grupoLigado(org: string, session: string, chatId: string): Promise<{ id: string; subject: string | null; contactId: string | null; conversationId: string | null } | null>;
  criarContatoDoGrupo(org: string, chatId: string, subject: string | null): Promise<string>;
  criarConversaDoGrupo(org: string, session: string, contactId: string, chatId: string): Promise<string>;
  vincular(org: string, grupoId: string, contactId: string, conversationId: string): Promise<void>;
  inserirMensagem(row: Record<string, unknown>): Promise<"ok" | "duplicada">;
  marcarConversa(org: string, conversationId: string, preview: string | null, quando: string): Promise<void>;
}

export async function gravarMensagemDeGrupo(
  db: IngestDeGrupoDb,
  e: EntradaDeGrupo,
): Promise<"gravada" | "grupo_desligado" | "duplicada" | "vazia"> {
  if (!e.body && !e.mediaUrl) return "vazia";
  const grupo = await db.grupoLigado(e.organizationId, e.channelSessionId, e.groupChatId);
  if (!grupo) return "grupo_desligado";

  let contactId = grupo.contactId;
  let conversationId = grupo.conversationId;
  if (!contactId || !conversationId) {
    contactId ??= await db.criarContatoDoGrupo(e.organizationId, e.groupChatId, grupo.subject);
    conversationId ??= await db.criarConversaDoGrupo(e.organizationId, e.channelSessionId, contactId, e.groupChatId);
    await db.vincular(e.organizationId, grupo.id, contactId, conversationId);
  }

  const remetente = e.direction === "inbound" && e.remetente ? remetenteDeGrupoSchema.safeParse(e.remetente) : null;
  const agora = new Date().toISOString();
  const resultado = await db.inserirMensagem({
    organization_id: e.organizationId,
    conversation_id: conversationId,
    channel_session_id: e.channelSessionId,
    contact_id: contactId,
    external_id: e.externalId,
    type: e.type,
    direction: e.direction,
    status: e.direction === "inbound" ? "delivered" : "sent",
    body: e.body,
    media_url: e.mediaUrl,
    media_mime: e.mediaMime,
    sent_via: "external_device",
    sent_at: e.sentAt,
    delivered_at: e.direction === "inbound" ? agora : null,
    metadata: {
      raw_type: e.rawType,
      ...(remetente?.success ? { group_sender: remetente.data } : {}),
    },
  });
  if (resultado === "duplicada") return "duplicada";
  await db.marcarConversa(e.organizationId, conversationId, e.body ? e.body.slice(0, 140) : null, e.sentAt);
  return "gravada";
}

/** Implementação real. `admin` é service role: toda consulta filtra `organization_id`. */
export function criarIngestDeGrupoDb(admin: SupabaseClient): IngestDeGrupoDb {
  return {
    async grupoLigado(org, session, chatId) {
      const { data } = await admin
        .from("channel_session_groups")
        .select("id, subject, contact_id, conversation_id")
        .eq("organization_id", org)
        .eq("channel_session_id", session)
        .eq("group_chat_id", chatId)
        .eq("enabled", true)
        .maybeSingle();
      const r = data as { id: string; subject: string | null; contact_id: string | null; conversation_id: string | null } | null;
      return r ? { id: r.id, subject: r.subject, contactId: r.contact_id, conversationId: r.conversation_id } : null;
    },
    async criarContatoDoGrupo(org, chatId, subject) {
      const nome = subject ?? "Grupo de WhatsApp";
      const { data, error } = await admin
        .from("contacts")
        .insert({ organization_id: org, name: nome, display_name: nome, kind: "whatsapp_group", source: "whatsapp_group", source_metadata: { group_chat_id: chatId } })
        .select("id")
        .single();
      if (error) throw error;
      return (data as { id: string }).id;
    },
    async criarConversaDoGrupo(org, session, contactId, chatId) {
      const { data, error } = await admin
        .from("conversations")
        .insert({ organization_id: org, contact_id: contactId, channel_session_id: session, channel: "whatsapp", status: "open", is_group: true, group_chat_id: chatId })
        .select("id")
        .single();
      if (error) throw error;
      return (data as { id: string }).id;
    },
    async vincular(org, grupoId, contactId, conversationId) {
      const { error } = await admin
        .from("channel_session_groups")
        .update({ contact_id: contactId, conversation_id: conversationId })
        .eq("organization_id", org)
        .eq("id", grupoId);
      if (error) logger.warn("[grupos.ingest] vínculo do grupo não gravado", { organization_id: org, grupo_id: grupoId, causa: error.message });
    },
    async inserirMensagem(row) {
      const { error } = await admin.from("messages").insert(row);
      if (!error) return "ok";
      if (error.code === "23505") return "duplicada";
      throw error;
    },
    async marcarConversa(org, conversationId, preview, quando) {
      const { error } = await admin
        .from("conversations")
        .update({ last_message_at: quando, last_message_preview: preview })
        .eq("organization_id", org)
        .eq("id", conversationId);
      if (error) logger.warn("[grupos.ingest] conversa não carimbada", { organization_id: org, conversation_id: conversationId, causa: error.message });
    },
  };
}
```

Before completing the step, check `lib/channels/marcar-conversa.ts` how the stamp is done (column names and RPC). If `marcarConversaComMensagem(...)` exists, use it in `marcarConversa` instead of the `update` by hand.

Two runs with two simultaneous webhooks from the same new group would create two contacts. Solve with a partial `unique`: add to the Task 1 migration, and to the invariant test, `create unique index if not exists uq_contacts_grupo on public.contacts (organization_id, (source_metadata->>'group_chat_id')) where kind = 'whatsapp_group';`. At `criarContatoDoGrupo`, capture `23505` and reread the existing contact by the same peer.

- [ ] **Step 4: Ligar em `lib/waha/ingest.ts`**

In `handleInbound`, replace `if (parsed.kind === "group") return; // grupos não fazem binding CRM` with:

```ts
  if (parsed.kind === "group") {
    // Grupo só entra se estiver LIGADO em Conexões › Grupos; o resto é descartado, como antes.
    // Nada de pós-entrada, lead, opt-out ou pipeline de IA: ver lib/grupos/ingest.ts.
    if (!p.id) return;
    const autor = p.author ?? p.participant ?? null;
    const autorParsed = autor ? parseChatId(autor) : null;
    await gravarMensagemDeGrupo(criarIngestDeGrupoDb(admin), {
      organizationId: session.organization_id,
      channelSessionId: session.id,
      groupChatId: chatId,
      direction: "inbound",
      externalId: p.id,
      type: resolveMessageType(p),
      body: bodyOf(p),
      mediaUrl: mediaUrlOf(p),
      mediaMime: mediaMimeOf(p),
      sentAt: dataDoTimestamp(p.timestamp, new Date().toISOString()),
      remetente: {
        name: notifyNameOf(p),
        phone: autorParsed?.kind === "phone" ? canonicalPhoneBR(autorParsed.phone) : null,
        lid: autorParsed?.kind === "lid" ? autorParsed.lid : null,
      },
      rawType: p.type ?? null,
    });
    return;
  }
```

In `handleOutboundFromUserPhone`, the same deviation with `direction: "outbound"` and `remetente: null`, **after** echo recognition (`ehEcoDeEnvioNosso`): the response that the attendant sent via inbox returns via the webhook and cannot be entered again. Check the order of the guards in this function before inserting.

If `p.author`/`p.participant` do not exist in type `WahaPayload`, append them as `string | null | undefined` (the doctrine: "Sender is `p.author`, not `p.from`"). Confirm the real name of the field by the Task 0 fixture.

Imports no topo: `import { criarIngestDeGrupoDb, gravarMensagemDeGrupo } from "@/lib/grupos/ingest";`.

- [ ] **Step 5: Run tests on the group and the existing ingest**

Run: `pnpm exec vitest run lib/grupos/ingest.test.ts lib/waha`
Expected: PASS. Old tests that stated "group is discarded" are still valid for group **disconnected**. If one asserted "no writing to `@g.us`" with a fake bank that doesn't know `channel_session_groups`, adjust the fake bank to respond "not connected" and keep the assertion.

- [ ] **Step 6: Sabotar**

In `gravarMensagemDeGrupo`, change `if (!grupo) return "grupo_desligado";` to `if (false) ...`. Predicted: red in "group off: discard without recording anything". Restore.

- [ ] **Step 7: Commit**

```bash
git add lib/grupos/ingest.ts lib/grupos/ingest.test.ts lib/waha/ingest.ts lib/waha/types.ts supabase/migrations/*_grupos_na_inbox.sql supabase/baseline.sql tests/invariants/grupos-na-inbox.test.ts
git commit -m "feat(grupos): mensagem de grupo ligado entra na inbox com o remetente, sem pós-entrada"
```

---

### Task 8: Agent notification and contacts outside the lists

**Files:**
- Modify: `lib/notifications/push.handler.ts:112`
- Modify: `app/api/v1/contacts/_handler.ts` (listagem, linha ~100)
- Modify: `lib/campanhas/consulta-de-audiencia.ts` (lines ~66 and ~112)
- Test: `lib/notifications/push.handler.test.ts` (existing or new), `tests/unit/grupo-fora-de-listas.test.ts` (new)

**Interfaces:**
- Consumes: evento `message.group_received` (Task 1); `contacts.kind` (Task 1).

- [ ] **Step 1: Sign-up and list testing**

```ts
// tests/unit/grupo-fora-de-listas.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { webPushInboundHandler } from "@/lib/notifications/push.handler";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";

describe("grupos: quem escuta e quem não escuta", () => {
  it("a notificação do atendente escuta mensagem de grupo", () => {
    expect(webPushInboundHandler.events).toContain("message.group_received");
  });

  it("nenhum outro consumidor registrado escuta message.group_received", async () => {
    const { handlersParaTeste } = await import("@/lib/event-log/dispatcher");
    ensureHandlersRegistered();
    const escutam = handlersParaTeste()
      .filter((h) => h.events.includes("message.group_received"))
      .map((h) => h.key);
    expect(escutam).toEqual([webPushInboundHandler.key]);
  });

  it("listagem de contatos e audiência de campanha excluem o contato de grupo", () => {
    for (const arquivo of ["app/api/v1/contacts/_handler.ts", "lib/campanhas/consulta-de-audiencia.ts"]) {
      expect(readFileSync(arquivo, "utf8"), arquivo).toMatch(/\.eq\(\s*["']kind["']\s*,\s*["']person["']\s*\)/);
    }
  });
});
```

If `dispatcher` does not display the list of registered handlers, add `export function handlersParaTeste(): readonly EventHandler[]` to it (read only, with no effect). It's the piece that makes the lock possible: a future consumer who listens to the group event fails here, with name.

- [ ] **Step 2: Run and watch fail**

Run: `pnpm exec vitest run tests/unit/grupo-fora-de-listas.test.ts`
Expected: FAIL (event is not in the push list; queries do not filter `kind`).

- [ ] **Step 3: Implementar**

- `lib/notifications/push.handler.ts:112`: `events: ["message.received", "message.group_received", "lead.assigned", "lead.won", "lead.lost", "user.mentioned"],`. Check the handler body to see if it uses `event_type === "message.received"` to choose the notification text. If used, address `message.group_received` in the same branch, with the title "New message in group".
- `app/api/v1/contacts/_handler.ts`: in the listing query (that of `listContactsHandler`, line ~100), add `.eq("kind", "person")` right after `.eq("organization_id", ctx.organization_id)`.
- `lib/campanhas/consulta-de-audiencia.ts`: nas duas consultas, `.eq("kind", "person")`.

If `lib/database.types.ts` doesn't have `kind` in `contacts` and typecheck complains, regenerate the types against the local bank (`npx supabase gen types typescript --local > lib/database.types.ts`) and check the diff: it should only add `kind` and `channel_session_groups`.

- [ ] **Step 4: Rotate**

Run: `pnpm exec vitest run tests/unit/grupo-fora-de-listas.test.ts lib/notifications app/api/v1/contacts lib/campanhas`
Expected: PASS.

- [ ] **Step 5: Sabotar**

Tire `"message.group_received"` do push. Previsto: 1 vermelho. Restaure.

- [ ] **Step 6: Commit**

```bash
git add lib/notifications/push.handler.ts lib/event-log/dispatcher.ts app/api/v1/contacts/_handler.ts lib/campanhas/consulta-de-audiencia.ts tests/unit/grupo-fora-de-listas.test.ts lib/database.types.ts
git commit -m "feat(grupos): atendente é notificado; contato de grupo fica fora de listas e campanhas"
```

---

### Task 9: Link groups screen (Connections)

**Files:**
- Create: `components/connections/GruposSheet.tsx`
- Modify: `components/connections/ConnectionsClient.tsx` (button next to "Send Protection", line ~436, and the sheet, line ~462)
- Test: `components/connections/GruposSheet.test.tsx`

**Interfaces:**
- Consumes: `GET/PUT /api/v1/channel-sessions/[id]/groups` (Task 6).
- Produces: `GruposSheet({ channelId: string; onClose: () => void })`.

- [ ] **Step 1: Test (React Testing Library, in the pattern of `components/connections/PairingOptions.test.tsx`)**

```tsx
// components/connections/GruposSheet.test.tsx
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GruposSheet } from "./GruposSheet";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
const resposta = (data: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(status < 400 ? { data } : { error: data }), { status }));

describe("GruposSheet", () => {
  it("lista os grupos com o estado de cada um", async () => {
    fetchMock.mockReturnValueOnce(resposta([{ chatId: "1@g.us", subject: "Cliente A", enabled: true, enabledAt: "2026-09-23T00:00:00Z" }, { chatId: "2@g.us", subject: "Família", enabled: false, enabledAt: null }]));
    render(<GruposSheet channelId="s1" onClose={() => {}} />);
    expect(await screen.findByText("Cliente A")).toBeInTheDocument();
    expect(screen.getByText("Família")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /Cliente A/ })).toBeChecked();
    expect(screen.getByRole("switch", { name: /Família/ })).not.toBeChecked();
  });

  it("ao ligar o primeiro grupo, avisa sobre o volume antes de enviar", async () => {
    fetchMock.mockReturnValueOnce(resposta([{ chatId: "2@g.us", subject: "Família", enabled: false, enabledAt: null }]));
    render(<GruposSheet channelId="s1" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("switch", { name: /Família/ }));
    expect(await screen.findByText(/passa a enviar mensagens de todos os grupos/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falha do WhatsApp mantém a chave desligada e mostra o erro", async () => {
    fetchMock
      .mockReturnValueOnce(resposta([{ chatId: "1@g.us", subject: "A", enabled: false, enabledAt: null }, { chatId: "2@g.us", subject: "B", enabled: true, enabledAt: "x" }]))
      .mockReturnValueOnce(resposta({ code: "filtro_nao_confirmado", message: "x" }, 502));
    render(<GruposSheet channelId="s1" onClose={() => {}} />);
    const chave = await screen.findByRole("switch", { name: /^A/ });
    fireEvent.click(chave);
    await waitFor(() => expect(screen.getByText(/não confirmou/i)).toBeInTheDocument());
    expect(chave).not.toBeChecked();
  });
});
```

- [ ] **Step 2: Run and watch fail**

Run: `pnpm exec vitest run components/connections/GruposSheet.test.tsx`
Expected: FAIL (component does not exist).

- [ ] **Step 3: Implement** (copy `Sheet`, `Switch`, `Button` and `t()` the same way `AntiBanSheet.tsx` imports them)

```tsx
// components/connections/GruposSheet.tsx
"use client";
/**
 * Conexões › Grupos: quais grupos deste número aparecem na inbox. Só gerente+ abre isto
 * (a rota também exige). A IA nunca responde em grupo; o texto diz isso na tela.
 */
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/lib/i18n/use-t";

interface Grupo { chatId: string; subject: string | null; enabled: boolean; enabledAt: string | null }

const AVISO_DE_VOLUME =
  "A partir de agora, o WhatsApp deste número passa a enviar mensagens de todos os grupos para o sistema. Só os grupos ligados aparecem no chat; os outros são descartados.";

export function GruposSheet({ channelId, onClose }: { channelId: string; onClose: () => void }) {
  const t = useT();
  const [grupos, setGrupos] = useState<Grupo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, setPendente] = useState<Grupo | null>(null);
  const [salvando, setSalvando] = useState<string | null>(null);

  async function carregar() {
    setErro(null);
    const res = await fetch(`/api/v1/channel-sessions/${channelId}/groups`);
    const j = (await res.json().catch(() => null)) as { data?: Grupo[] } | null;
    if (!res.ok || !j?.data) { setErro(t("Não consegui ler os grupos deste número.")); return; }
    setGrupos(j.data);
  }
  useEffect(() => { void carregar(); }, [channelId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function gravar(g: Grupo, enabled: boolean) {
    setSalvando(g.chatId); setErro(null);
    const res = await fetch(`/api/v1/channel-sessions/${channelId}/groups`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ group_chat_id: g.chatId, subject: g.subject, enabled }),
    });
    setSalvando(null);
    if (!res.ok) {
      setErro(res.status === 502 ? t("O WhatsApp não confirmou a mudança. Nada foi alterado; tente de novo.") : t("Não foi possível salvar."));
      return;
    }
    setGrupos((atual) => atual?.map((x) => (x.chatId === g.chatId ? { ...x, enabled } : x)) ?? null);
  }

  function alternar(g: Grupo, enabled: boolean) {
    const nenhumLigado = !(grupos ?? []).some((x) => x.enabled);
    if (enabled && nenhumLigado) { setPendente(g); return; }
    void gravar(g, enabled);
  }

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{t("Grupos")}</SheetTitle>
          <SheetDescription>
            {t("Grupos ligados aparecem no chat para os atendentes responderem. A IA nunca responde em grupo.")}
          </SheetDescription>
        </SheetHeader>
        <Button variant="outline" size="sm" onClick={() => void carregar()}>{t("Atualizar lista")}</Button>
        {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
        {pendente && (
          <div role="alertdialog" className="rounded-md border p-3 text-sm">
            <p>{t(AVISO_DE_VOLUME)}</p>
            <div className="mt-2 flex gap-2">
              <Button size="sm" onClick={() => { const g = pendente; setPendente(null); void gravar(g, true); }}>{t("Ligar mesmo assim")}</Button>
              <Button size="sm" variant="outline" onClick={() => setPendente(null)}>{t("Cancelar")}</Button>
            </div>
          </div>
        )}
        <ul className="mt-3 space-y-2">
          {(grupos ?? []).map((g) => (
            <li key={g.chatId} className="flex items-center justify-between gap-3">
              <span className="text-sm">{g.subject ?? t("Grupo sem nome")}</span>
              <Switch
                aria-label={`${g.subject ?? t("Grupo sem nome")}`}
                checked={g.enabled}
                disabled={salvando === g.chatId}
                onCheckedChange={(v) => alternar(g, v)}
              />
            </li>
          ))}
        </ul>
        {grupos?.length === 0 && <p className="text-sm text-muted-foreground">{t("Este número não está em nenhum grupo.")}</p>}
      </SheetContent>
    </Sheet>
  );
}
```

Check the real paths of `Sheet`, `Switch` and the translation hook in `AntiBanSheet.tsx` and use them. If there is no `Switch` in `components/ui`, use the `Checkbox` that exists with `role="switch"`.

At `ConnectionsClient.tsx`:

- estado `const [gruposId, setGruposId] = useState<string | null>(null);`
- next to the "Sending Protection" button, the button below. Use the data the customer already has for role and capacity; If the card doesn't have the user's role, read it from the same place that decides `canWrite` from `AntiBanSheet`:

```tsx
{podeGerenciarGrupos(c) && (
  <Button variant="outline" size="sm" onClick={() => setGruposId(c.id)}>
    <UsersThree size={14} aria-hidden />
    {t("Grupos")}
  </Button>
)}
```

com `podeGerenciarGrupos = (c) => ehGerente && capabilitiesOf(c.provider).groups !== "none"`;
- e o sheet: `{gruposId !== null && <GruposSheet channelId={gruposId} onClose={() => setGruposId(null)} />}`.

- [ ] **Step 4: Rotate**

Run: `pnpm exec vitest run components/connections && pnpm lint:channels && pnpm exec eslint components/connections/GruposSheet.tsx components/connections/ConnectionsClient.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add components/connections/GruposSheet.tsx components/connections/GruposSheet.test.tsx components/connections/ConnectionsClient.tsx
git commit -m "feat(grupos): Conexões › Grupos liga e desliga cada grupo do número"
```

---

### Task 10: Group in inbox (label, sender, filter)

**Files:**
- Modify: `components/inbox/ConversationListItem.tsx`
- Modify: `components/inbox/MessageBubble.tsx`
- Modify: `components/inbox/InboxFilters.tsx` and the conversation listing handle (`app/api/v1/conversations/_handler.ts`), if the filter is server-side
- Test: `components/inbox/MessageBubble.test.tsx` (existente), `components/inbox/ConversationListItem.test.tsx` (novo)

**Interfaces:**
- Consumes: `lerRemetenteDeGrupo`, `rotuloDoRemetente` (Task 2); `conversations.is_group`.

- [ ] **Step 1: Confirm that `is_group` reaches your inbox**

```bash
grep -nE "SELECT_COLS|is_group" app/api/v1/conversations/_handler.ts | head -5
grep -nE "is_group" lib/types/messaging.ts
```

If `SELECT_COLS` does not have `is_group`, add it, and add `is_group: boolean` to the `Conversation` type in `lib/types/messaging.ts`.

- [ ] **Step 2: Testing**

In `components/inbox/MessageBubble.test.tsx`, a new case (copy `render` and the minimum props of existing cases from the file):

```tsx
it("mensagem de grupo mostra quem mandou acima do balão", () => {
  renderBubble({ direction: "inbound", body: "bom dia", metadata: { group_sender: { name: "Maria", phone: "+5521999990000", lid: null } } });
  expect(screen.getByText("Maria · +5521999990000")).toBeInTheDocument();
});
it("mensagem individual não mostra remetente", () => {
  renderBubble({ direction: "inbound", body: "bom dia", metadata: {} });
  expect(screen.queryByText(/·/)).toBeNull();
});
```

`components/inbox/ConversationListItem.test.tsx` (new; copy the minimum props from where `ConversationListItem` is used into `ConversationList.tsx`):

```tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ConversationListItem } from "./ConversationListItem";
import { conversaDeExemplo } from "./__fixtures__/conversa";

describe("ConversationListItem", () => {
  it("conversa de grupo tem a etiqueta Grupo", () => {
    render(<ConversationListItem conversation={{ ...conversaDeExemplo, is_group: true }} {...conversaDeExemplo.props} />);
    expect(screen.getByText("Grupo")).toBeInTheDocument();
  });
  it("conversa individual não tem", () => {
    render(<ConversationListItem conversation={{ ...conversaDeExemplo, is_group: false }} {...conversaDeExemplo.props} />);
    expect(screen.queryByText("Grupo")).toBeNull();
  });
});
```

Create `components/inbox/__fixtures__/conversa.ts` with a minimum valid conversation (the props required by the component) and reuse it. Don't invent fields: read the component's props type.

- [ ] **Step 3: Run and watch fail**

Run: `pnpm exec vitest run components/inbox/MessageBubble.test.tsx components/inbox/ConversationListItem.test.tsx`
Expected: FAIL in new cases.

- [ ] **Step 4: Implementar**

- `MessageBubble.tsx`: `const remetente = message.direction === "inbound" ? lerRemetenteDeGrupo(message.metadata) : null;` and, above the contents of the balloon, `{remetente && <p className="mb-0.5 text-[11px] font-medium text-muted-foreground">{rotuloDoRemetente(remetente)}</p>}`.
- `ConversationListItem.tsx`: next to the name, `{conversation.is_group && <Badge variant="secondary">{t("Grupo")}</Badge>}` (use `Badge` that the file already imports or `components/ui/badge`).
- `InboxFilters.tsx`: a "Groups" option that sends `is_group=true` to the listing. In the conversation handler, accept `is_group` in the query (Zod, `z.enum(["true","false"]).optional()`) and apply `.eq("is_group", q.is_group === "true")` when present. Without the filter, the list shows everything, just like today.

- [ ] **Step 5: Rotate**

Run: `pnpm exec vitest run components/inbox app/api/v1/conversations`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add components/inbox app/api/v1/conversations lib/types/messaging.ts
git commit -m "feat(grupos): inbox mostra a etiqueta de grupo, quem mandou e o filtro Grupos"
```

---

### Task 11: AI never responds in groups (explicit proof)

**Files:**
- Test: `tests/unit/ia-nunca-responde-grupo.test.ts` (new)

**Interfaces:**
- Consumes: `drain.ts` (guarda existente de `is_group`), `ai-response-worker.handler.ts`.

- [ ] **Step 1: Test**

```ts
// tests/unit/ia-nunca-responde-grupo.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { aiResponseHandler } from "@/workers/ai-response-worker.handler";

describe("a IA nunca responde em grupo", () => {
  it("o worker de resposta não escuta o evento de grupo", () => {
    expect(aiResponseHandler.events).not.toContain("message.group_received");
    expect(aiResponseHandler.events).toEqual(["message.received"]);
  });
  it("o motor do agente mantém a guarda de conversa de grupo (segunda camada)", () => {
    const drain = readFileSync("lib/agent-engine/edge/crm/drain.ts", "utf8");
    expect(drain).toMatch(/is_group !== false/);
  });
});
```

- [ ] **Step 2: Rotate**

Run: `pnpm exec vitest run tests/unit/ia-nunca-responde-grupo.test.ts`
Expected: PASS (it is a state test; Task 1 has already taken `message.received` from the group).

- [ ] **Step 3: Sabotar**

Add `"message.group_received"` to the list of `aiResponseHandler.events`. Predicted: red. Restore.

- [ ] **Step 4: Commit**

```bash
git add tests/unit/ia-nunca-responde-grupo.test.ts
git commit -m "test(grupos): a IA nunca responde em grupo, em duas camadas"
```

---

### Task 12: Doctrine, fragment and complete gates

**Files:**
- Modify: `CLAUDE.md` (section WAHA, line "Groups: SKIP CRM binding…")
- Modify: `AGENTS.md`, if it repeats this line
- Create: `.changes/grupos-na-inbox.md`

- [ ] **Step 1: Atualizar a doutrina**

Replace the group line in the WAHA section of `CLAUDE.md` with:

```markdown
- Grupos: entram **só os ligados** em Conexões › Grupos (`channel_session_groups`). O grupo ligado vira conversa `is_group` com um contato `kind = 'whatsapp_group'` que nunca entra em funil, lista, campanha ou IA; o remetente é `p.author` (nunca `p.from`), gravado em `messages.metadata.group_sender` (`lib/messaging/remetente-de-grupo.ts`). Para conversa de grupo o banco emite `message.group_received`, e não `message.received`, e o roteamento automático pula grupo. O filtro `ignore.groups` do WAHA é propriedade desta funcionalidade (`definirRecebimentoDeGrupos`); compatibilidade e convergência não o tocam. Spec: `docs/superpowers/specs/2026-09-23-grupos-na-inbox-design.md`
```

`grep -n "SKIP CRM binding" AGENTS.md`: if it appears, make the same exchange.

- [ ] **Step 2: Fragmento**

```markdown
---
impacto: capacidade_nova
secao: adicionado
titulo: Grupos de clientes no chat, com resposta dos atendentes
---

Em **Conexões**, o botão **Grupos** de cada número conectado por QR Code lista os grupos em que ele está. Cada grupo tem uma chave, e todos vêm desligados. Os grupos ligados aparecem no chat com a etiqueta **Grupo**, mostram quem mandou cada mensagem e podem ser respondidos pelos atendentes como qualquer conversa. **A IA nunca responde em grupo**, e grupo não vira negócio no funil, não entra em campanha nem em listas de contatos. Só gerente e administrador ligam grupos. Ao ligar o primeiro grupo de um número, o WhatsApp dele passa a enviar as mensagens de todos os grupos para o sistema, que descarta os não escolhidos. Ao desligar o último, tudo volta a ser como antes. Entram só as mensagens que chegarem depois de ligar.
```

Run: `pnpm release:conferir`
Expected: the fragment appears in the list, without any form error.

- [ ] **Step 3: Complete Gates**

```bash
rm -f tsconfig*.tsbuildinfo; pnpm typecheck; echo exit=$?
pnpm lint; echo exit=$?
pnpm lint:channels; echo exit=$?
pnpm test:unit > /tmp/vt.log 2>&1; echo exit=$?
grep -aE "Test Files|Tests |Errors " /tmp/vt.log | tail -3
grep -aE "^ *FAIL " /tmp/vt.log | sed 's/ > .*//' | sort | uniq -c
pnpm test:db; echo exit=$?
```

Expected: typecheck, lint and `lint:channels` with exit 0. In `test:unit`, compare the list of red files with that of `main` run on this same machine (on this Windows there are already failures that are not due to this change): **no new red files**. `test:db` with exit 0.

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md AGENTS.md .changes/grupos-na-inbox.md
git commit -m "docs(grupos): doutrina de grupos na inbox e nota de versão"
```

---

### Task 13: On-Screen Proof (DoD 12)

With the local environment on the air (`docker compose -f docker-compose.local.yml --env-file .env.local up -d --build`), the **test number** connected and **a test group created for this**, with a second cell phone inside. Never a group of real customers.

**Files:**
- Create: `evidence/grupos-na-inbox/2026-09-23/*.png`
- Modify: `docs/testing/user-journey-map.md` (cases and result)

- [ ] **Step 1: Connect the group** in Connections › Groups, via the browser, logged in as admin. Capture: the list with the connected test group and the volume warning.
- [ ] **Step 2: Message from the second cell phone in the group** appears in the inbox with the label "Group" and the name of the person who sent it. Capture.
- [ ] **Step 3: Response via inbox** arrives in the group (check on cell phone). Inbox capture.
- [ ] **Step 4: "stop" in the group**: check in the bank that the group contact continues with `is_blocked = false` and that no agent execution was created:

```bash
MSYS_NO_PATHCONV=1 docker run --rm --network host postgres:15-alpine psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -Atc "select kind,is_blocked from contacts where kind='whatsapp_group'; select event_type,count(*) from event_log where created_at > now()-interval '10 minutes' and event_type like 'message.%received' group by 1;"
```

Expected: `whatsapp_group|f`; just `message.group_received` for group messages.
- [ ] **Step 5: Disconnect the group** and send another message: it does not appear. Capture.
- [ ] **Step 6: Register** in `docs/testing/user-journey-map.md` a "Groups in inbox" journey with the 5 cases and the result, and commit the evidence:

```bash
git add evidence/grupos-na-inbox docs/testing/user-journey-map.md
git commit -m "test(grupos): prova na tela da jornada de grupos na inbox"
```

---

## Outside this plan (from the spec)

History prior to calling; list of attendants by group (exit 2); moderation, members and
create or leave a group; groups on `limited` channels.
