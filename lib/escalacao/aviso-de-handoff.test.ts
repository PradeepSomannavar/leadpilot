import { test } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EventRow } from '@/lib/event-log/dispatcher';
import type { CanalDoAviso, ConfigDoAviso, PacingDoAviso, TransporteDoAviso } from './aviso-ao-suporte';
import type { AvisoHandoffDeps, EstadoEnvioHandoff } from './aviso-de-handoff';
import assert from 'node:assert/strict';
import {
  aplicaAvisoHandoff, criarPersistenciaAvisoHandoff, textoDoAvisoHandoff,
  corpoComResultadoHandoff, EVENTO_AVISO_HANDOFF, MARCA_ENVIO_HANDOFF,
  MARCA_EPISODIO_HANDOFF,
} from './aviso-de-handoff';

const ORG = '10000000-0000-4000-8000-000000000001';
const CONV = '20000000-0000-4000-8000-000000000002';
const EVENT = '30000000-0000-4000-8000-000000000003';
const CENTRAL = '40000000-0000-4000-8000-000000000004';
const CONTACT = '50000000-0000-4000-8000-000000000005';
const CHANNEL = '60000000-0000-4000-8000-000000000006';
const NOW = '2026-10-24T12:00:00.000Z';

// Simula apenas o contrato PostgREST (filtros + CAS indivisível). Não é prova
// de SQL executado, RLS, conexão externa nem entrega real de WhatsApp.
type Rows = {
  event_log: EventRow[];
  conversations: { id: string; organization_id: string; contact_id: string; status: string;
    bot_silenced_until: string | null; metadata: Record<string, unknown> }[];
  agent_inbox_items: { id: string; organization_id: string; ref_kind: string; ref_id: string; body: string }[];
  organizations: { id: string; settings: Record<string, unknown> }[];
};
type Row = Rows[keyof Rows][number];
type Change = { metadata?: Record<string, { estado?: string }>; body?: string };
type Result = { data: Row | Row[] | null; error: { message: string } | null };
function database(rows: Rows) {
  const queries: { tabela: keyof Rows; filtros: [string, unknown][]; alteracao?: Change }[] = [];
  const api = { linhas: rows, consultas: queries, falharResultado: false,
    aposLeitura: undefined as ((table: keyof Rows) => Promise<void>) | undefined,
    from(tableLocal: keyof Rows) {
      const filters: [string, unknown][] = []; let change: Change | undefined;
      const q = {
        select() { return q; },
        update(value: Change) { change = value; return q; },
        eq(column: string, valueLocal: unknown) { filters.push([column, valueLocal]); return q; },
        is(columnLocal: string, valueLocal2: unknown) { filters.push([columnLocal, valueLocal2]); return q; },
        maybeSingle() { return run(true); },
        then(resolve: (result: Result) => unknown, reject?: (errorLocal: unknown) => unknown) { return run(false).then(resolve, reject); },
      };
      async function run(single: boolean): Promise<Result> {
        queries.push({ tabela: tableLocal, filtros: structuredClone(filters), alteracao: change });
        const selected = rows[tableLocal].filter(rowLocal => filters.every(([columnLocal2, valueLocal3]) =>
          columnLocal2 === 'metadata' ? JSON.stringify((rowLocal as unknown as Record<string, unknown>).metadata) === valueLocal3 : (rowLocal as unknown as Record<string, unknown>)[columnLocal2] === valueLocal3));
        if (change?.metadata?.[MARCA_ENVIO_HANDOFF]?.estado === 'enviado' && api.falharResultado) {
          api.falharResultado = false;
          return { data: null, error: { message: 'simulado' } };
        }
        if (change) for (const rowLocal2 of selected) Object.assign(rowLocal2, structuredClone(change));
        const data = structuredClone(single ? selected[0] ?? null : selected);
        if (!change && api.aposLeitura) await api.aposLeitura(tableLocal);
        return { data, error: null };
      }
      return q;
    },
  };
  return api;
}
function fixture() {
  const row: EventRow = { id: EVENT, organization_id: ORG, event_type: EVENTO_AVISO_HANDOFF,
    entity_kind: 'conversation', entity_id: CONV, payload: { central_id: CENTRAL },
    metadata: { source: 'human_handoff' }, consumed_by: [], attempts: 0, created_at: NOW };
  const admin = database({
    event_log: [structuredClone(row)],
    conversations: [{ id: CONV, organization_id: ORG, contact_id: CONTACT,
      status: 'pending', bot_silenced_until: 'infinity', metadata: { [MARCA_EPISODIO_HANDOFF]: EVENT } }],
    agent_inbox_items: [{ id: CENTRAL, organization_id: ORG, ref_kind: 'conversation', ref_id: CONV,
      body: 'Uma pessoa precisa assumir esta conversa.' }],

    organizations: [{ id: ORG, settings: { crm: {} } }],
  });
  const config: ConfigDoAviso = { organization_id: ORG, channel_session_id: CHANNEL,
    telefone_destino: '+5511999990000', destino_jid: null, ligado: true, resposta_whatsapp_habilitada: false };
  const channel: CanalDoAviso = { id: CHANNEL, status: 'WORKING', archived_at: null, aceitaMensagemLivre: true };
  const calls: Parameters<TransporteDoAviso['envia']>[] = [];
  const pacing: Parameters<PacingDoAviso['registraEnvio']>[] = []; let now = new Date(NOW);
  const deps: AvisoHandoffDeps = {
    ...criarPersistenciaAvisoHandoff(admin as unknown as SupabaseClient),
    db: { carregaConfig: async org => { assert.equal(org, ORG); return structuredClone(config); },
      carregaCanal: async (org, id) => { assert.equal(org, ORG); assert.equal(id, CHANNEL); return channel; },
      contatoAnonimizado: async () => false, destinoEhDaPropriaOrganizacao: async () => false,
      registraJidDoAviso: async () => {} },
    transporte: { configurado: async () => true, resolveDestino: async () => 'destino-configurado',
      envia: async (...args) => { calls.push(args); return { externalId: 'recibo' }; } },
    pacing: { decide: async () => ({ liberado: true }), registraEnvio: async (...args) => { pacing.push(args); } },
    clock: () => now, urlPublica: 'https://crm.exemplo.test', origemDoDreno: () => 'worker',
  };
  return { deps, row, admin, config, canal: channel, chamadas: calls, pacing,
    avancar: (ms: number) => { now = new Date(now.getTime() + ms); },
    marca: () => admin.linhas.event_log[0]!.metadata[MARCA_ENVIO_HANDOFF] as EstadoEnvioHandoff | undefined,
  };
}

test('notices use only configured destinations after durable reservation, without conversation content', async () => {
  const f = fixture();
  f.deps.transporte.envia = async (...args) => {
    assert.equal(f.marca()!.estado, 'reservado');
    assert.equal(f.admin.linhas.agent_inbox_items.length, 1);
    f.chamadas.push(args); return { externalId: 'recibo' };
  };
  assert.equal((await aplicaAvisoHandoff(f.deps, f.row)).status, 'ok');
  assert.equal(f.chamadas.length, 1);
  assert.equal(f.chamadas[0]![2], 'destino-configurado');
  assert.match(f.chamadas[0]![3], new RegExp(`/app/inbox\\?id=${CONV}`));
  assert.doesNotMatch(f.chamadas[0]![3], /nome|diagnóstico|resumo|motivo/i);
  assert.equal(f.marca()!.estado, 'enviado');
  assert.equal(f.pacing.length, 1);
});

test('concurrency and replay make only one external attempt', async () => {
  const f = fixture();
  await Promise.all(Array.from({ length: 20 }, () => aplicaAvisoHandoff(f.deps, f.row)));
  await aplicaAvisoHandoff(f.deps, f.row);
  assert.equal(f.chamadas.length, 1);
  assert.equal(f.marca()!.estado, 'enviado');
  assert.equal(f.admin.linhas.agent_inbox_items[0]!.body.split('Team notification').length - 1, 1);
});

test('timeout after reservation is uncertain, never permission to resend', async () => {
  const f = fixture();
  f.deps.transporte.envia = async () => { f.chamadas.push([ORG, f.canal, 'destino-configurado', 'tentativa']); throw new Error('timeout'); };
  await aplicaAvisoHandoff(f.deps, f.row); f.avancar(600_000);
  await aplicaAvisoHandoff(f.deps, f.row);
  assert.equal(f.chamadas.length, 1); assert.equal(f.marca()!.estado, 'incerto');
  assert.match(f.admin.linhas.agent_inbox_items[0]!.body, /There will be no automatic resend/);
});

test('crash between reservation and transport permits no second attempt', async () => {
  const f = fixture(); await f.deps.reservar(f.row, NOW); f.avancar(180_000);
  await aplicaAvisoHandoff(f.deps, f.row);
  assert.equal(f.chamadas.length, 0); assert.equal(f.marca()!.estado, 'incerto');
});

test('persistence failure after acceptance never repeats sending', async () => {
  const f = fixture(); f.admin.falharResultado = true;
  await assert.rejects(aplicaAvisoHandoff(f.deps, f.row));
  assert.equal(f.chamadas.length, 1); assert.equal(f.marca()!.estado, 'reservado');
  f.avancar(180_000); await aplicaAvisoHandoff(f.deps, f.row);
  assert.equal(f.chamadas.length, 1); assert.equal(f.marca()!.estado, 'incerto');
});

test('concurrent cancellation never erases reservation or positive receipt', async () => {
  const f = fixture(); await f.deps.reservar(f.row, NOW);
  await f.deps.concluir(f.row, { estado: 'cancelado', em: NOW });
  assert.equal(f.marca()!.estado, 'reservado');
  await f.deps.concluir(f.row, { estado: 'enviado', em: NOW });
  await f.deps.concluir(f.row, { estado: 'incerto', em: NOW });
  assert.equal(f.marca()!.estado, 'enviado');
});

test('automatic resumption cancels pending notice; another episode may notify', async () => {
  const f = fixture(); f.admin.linhas.conversations[0]!.bot_silenced_until = null;
  await aplicaAvisoHandoff(f.deps, f.row);
  assert.equal(f.marca()!.estado, 'cancelado'); assert.equal(f.chamadas.length, 0);
  const id = '30000000-0000-4000-8000-000000000007';
  const newValue = { ...f.row, id }; f.admin.linhas.event_log.push(structuredClone(newValue));
  Object.assign(f.admin.linhas.conversations[0]!, { bot_silenced_until: 'infinity', metadata: { [MARCA_EPISODIO_HANDOFF]: id } });
  await aplicaAvisoHandoff(f.deps, newValue); assert.equal(f.chamadas.length, 1);
});

test('pacing and offline channels defer without consuming attempts', async () => {
  const f = fixture(); f.canal.status = 'STOPPED';
  assert.equal((await aplicaAvisoHandoff(f.deps, f.row)).status, 'retry');
  f.canal.status = 'WORKING'; f.deps.pacing.decide = async () => ({ liberado: false, motivo: 'espacamento', liberaEm: new Date(NOW) });
  assert.equal((await aplicaAvisoHandoff(f.deps, f.row)).status, 'retry');
  assert.equal(f.marca(), undefined); assert.equal(f.chamadas.length, 0);
  f.deps.pacing.decide = async () => ({ liberado: true });
  await aplicaAvisoHandoff(f.deps, f.row); assert.equal(f.chamadas.length, 1);
});

test('opt-in withdrawn on reread prevents sending', async () => {
  const f = fixture(); let reads = 0;
  f.deps.db.carregaConfig = async () => ({ ...f.config, ligado: ++reads === 1 });
  await aplicaAvisoHandoff(f.deps, f.row);
  assert.equal(f.chamadas.length, 0); assert.equal(f.marca()!.estado, 'cancelado');
});

test('organization-disabled transfers cancel before reservation', async () => {
  const f = fixture();
  f.admin.linhas.organizations[0]!.settings = { crm: { avisar_transferencia_no_whatsapp: false } };
  const r = await aplicaAvisoHandoff(f.deps, f.row);
  assert.equal(r.detail, 'desligado_em_transferencias');
  assert.equal(f.chamadas.length, 0); assert.equal(f.pacing.length, 0);
  assert.equal(f.marca()!.estado, 'cancelado');
});

test('only boolean false disables transfers; garbage and absence remain enabled', async () => {
  for (const crm of [{}, { avisar_transferencia_no_whatsapp: 'false' }, { avisar_transferencia_no_whatsapp: null }]) {
    const f = fixture(); f.admin.linhas.organizations[0]!.settings = { crm };
    assert.equal((await aplicaAvisoHandoff(f.deps, f.row)).status, 'ok', JSON.stringify(crm));
    assert.equal(f.chamadas.length, 1);
  }
});

test('cross-organization events neither read nor write this organization\'s data', async () => {
  const f = fixture();
  await assert.rejects(aplicaAvisoHandoff(f.deps, { ...f.row, organization_id: 'outra-org' }));
  assert.equal(f.chamadas.length, 0); assert.equal(f.marca(), undefined);
});

test('every adapter read and write includes organization_id', async () => {
  const f = fixture(); await aplicaAvisoHandoff(f.deps, f.row);
  assert.ok(f.admin.consultas.length > 6);

  for (const q of f.admin.consultas) {
    const columnLocal3 = q.tabela === 'organizations' ? 'id' : 'organization_id';
    assert.ok(q.filtros.some(([col, val]) => col === columnLocal3 && val === ORG));
  }
});

test('unreadable markers fail closed without releasing another send', async () => {
  const f = fixture(); f.admin.linhas.event_log[0]!.metadata[MARCA_ENVIO_HANDOFF] = 'corrompido';
  await aplicaAvisoHandoff(f.deps, f.row); assert.equal(f.chamadas.length, 0);
});

test('receipts replace only their own row, preserving Central additions', () => {
  const original = 'Passagem\nAdendo humano';
  const uncertain = corpoComResultadoHandoff(original, EVENT, { estado: 'incerto', em: NOW });
  const sent = corpoComResultadoHandoff(uncertain, EVENT, { estado: 'enviado', em: NOW });
  assert.match(sent, /^Passagem\nAdendo humano/);
  assert.equal(sent.split(`Team notification (${EVENT}): `).length - 1, 1);
  assert.match(sent, /accepted by the WhatsApp channel/);
});

test('replaces the same event\'s legacy receipt without changing other rows', () => {
  const otherReceipt = 'Aviso à equipe (outro-evento): aceito pelo canal de WhatsApp.';
  const original = `Passagem\nAviso à equipe (${EVENT}): entrega não confirmada.\n${otherReceipt}\nAdendo humano`;
  const sentLocal = corpoComResultadoHandoff(original, EVENT, { estado: 'enviado', em: NOW });
  assert.equal(
    sentLocal,
    `Passagem\n${otherReceipt}\nAdendo humano\nTeam notification (${EVENT}): accepted by the WhatsApp channel.`,
  );
});

test('links use the real route and remove configured query/fragment', () => {
  const text = textoDoAvisoHandoff('https://crm.exemplo.test/path?secreto=sim#fragmento', CONV);
  assert.ok(text);
  assert.match(text, new RegExp(`https://crm.exemplo.test/app/inbox\\?id=${CONV}`));
  assert.doesNotMatch(text, /secreto|fragmento/);
  assert.equal(textoDoAvisoHandoff('http://crm.exemplo.test', CONV), null);
  assert.equal(textoDoAvisoHandoff('https://user:password@crm.exemplo.test', CONV), null);
});

test('events without Central and HTTP-drain events never send', async () => {
  const f = fixture();
  assert.equal((await aplicaAvisoHandoff(f.deps, { ...f.row, payload: {} })).detail, 'evento_invalido');
  f.deps.origemDoDreno = () => 'request';
  assert.equal((await aplicaAvisoHandoff(f.deps, f.row)).status, 'retry');
  assert.equal(f.chamadas.length, 0); assert.equal(f.marca(), undefined);
});
test('closed, resolved and archived cancel pending notices', async () => {
  for (const status of ['closed', 'resolved', 'archived']) {
    const f = fixture(); f.admin.linhas.conversations[0]!.status = status;
    await aplicaAvisoHandoff(f.deps, f.row);
    assert.equal(f.chamadas.length, 0, status);
    assert.equal(f.marca()!.estado, 'cancelado', status);
  }
});
test('concurrent Central receipts never downgrade acceptance to uncertainty', async () => {
  const f = fixture(); await f.deps.reservar(f.row, NOW);
  let interleaved = false;
  f.admin.aposLeitura = async tableLocal2 => {
    if (tableLocal2 !== 'agent_inbox_items' || interleaved) return;
    interleaved = true;
    await f.deps.concluir(f.row, { estado: 'enviado', em: NOW });
  };
  await f.deps.concluir(f.row, { estado: 'incerto', em: NOW });
  assert.ok(interleaved);
  assert.equal(f.marca()!.estado, 'enviado');
  assert.match(f.admin.linhas.agent_inbox_items[0]!.body, /accepted by the WhatsApp channel/);
  assert.doesNotMatch(f.admin.linhas.agent_inbox_items[0]!.body, /entrega não confirmada/);
});
