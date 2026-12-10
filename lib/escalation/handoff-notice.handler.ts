import type { EventHandler } from '@/lib/event-log/dispatcher';
import { env } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase/admin';
import { origemDoDreno } from '@/lib/event-log/origem-do-dreno';
import { createChannelPacing } from '@/lib/agent-engine/pacing/ledger-supabase';
import { createSupabaseNoticeDb } from './notice-on-support';
import { createNoticeTransport } from './notice-on-support.handler';
import {
  applyHandoffNotice, createHandoffNoticePersistence, HANDOFF_NOTICE_EVENT,
  HANDOFF_NOTICE_HANDLER,
} from './handoff-notice';

export const handoffNoticeHandler: EventHandler = {
  key: HANDOFF_NOTICE_HANDLER,
  events: [HANDOFF_NOTICE_EVENT],
  naOrgParada: 'pula',
  async handle(row) {
    try {
      const admin = createAdminClient();
      return await applyHandoffNotice({
        ...createHandoffNoticePersistence(admin),
        db: createSupabaseNoticeDb(admin),
        transporte: await createNoticeTransport(admin),
        pacing: await createChannelPacing(admin),
        clock: () => new Date(), urlPublica: env.NEXT_PUBLIC_APP_URL, origemDoDreno,
      }, row);
    } catch {

      return { consumer_key: HANDOFF_NOTICE_HANDLER, status: 'error', detail: 'aviso_handoff_falha_persistencia' };
    }
  },
};