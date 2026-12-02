import { describe, expect, it } from 'vitest';

import {
  chaveDoAviso,
  decideAvisoForaDoHorario,
  enviaAvisoForaDoHorario,
  lerTextoDoAvisoForaDoHorario,
  type ContatoDoAviso,
  type EntradaDoAviso,
  type PortasDoAviso,
} from '@/lib/agent-engine/agent/aviso-fora-do-horario';
import {
  inicioDoPeriodoFechado,
  type JanelaDeAtendimento,
} from '@/lib/agent-engine/agent/janela-de-atendimento';
import { versionPatchSchema } from '@/lib/ai/agents/validation';


const WINDOW: JanelaDeAtendimento = {
  timezone: 'America/Sao_Paulo',
  start: '08:00',
  end: '18:00',
  weekdays: [1, 2, 3, 4, 5],
};

const TEXT = 'Recebemos sua mensagem e respondemos no próximo horário de atendimento.';


const WEDNESDAY_NIGHT = new Date('2026-10-08T01:00:00Z');

const WEDNESDAY_OF_MORNING = new Date('2026-10-07T13:00:00Z');

const THURSDAY_NIGHT = new Date('2026-10-09T01:00:00Z');

function contact(parcial: Partial<ContatoDoAviso> = {}): ContatoDoAviso {
  return {
    isBlocked: false,
    forceHuman: false,
    isAnonymized: false,
    phoneNumber: '+5511999990000',
    ...parcial,
  };
}

function entry(now: Date, parcial: Partial<EntradaDoAviso> = {}): EntradaDoAviso {
  return {
    organizationId: 'org-1',
    conversationId: 'conv-1',
    contactId: 'lead-1',
    channelSessionId: 'cs-1',
    texto: TEXT,
    janela: WINDOW,
    agora: now,
    ...parcial,
  };
}

function portasFalsas(
  parcial: {
    contato?: ContatoDoAviso | null;
    ehNumeroInterno?: boolean;
    pacingLiberado?: boolean;
  } = {},
) {
  const avisados = new Set<string>();
  const sent: Array<{ chave: string; body: string }> = [];
  const recordsOfPacing: number[] = [];

  const deps: PortasDoAviso = {
    leContato: async () =>
      parcial.contato === undefined ? contact() : parcial.contato,
    ehNumeroInterno: async () => parcial.ehNumeroInterno ?? false,
    jaAvisado: async (org, contact_Id, key) => avisados.has(key),
    pacing: {
      decide: async () =>
        parcial.pacingLiberado === false
          ? { liberado: false, motivo: 'daily_cap' }
          : { liberado: true },
      registraEnvio: async () => {
        recordsOfPacing.push(recordsOfPacing.length + 1);
      },
    },
    envia: async (e) => {
      avisados.add(e.chave);
      sent.push({ chave: e.chave, body: e.body });
    },
  };

  return { deps, enviadas: sent, registrosDePacing: recordsOfPacing };
}

describe('outside opening hours: the notice (#1926)', () => {
  it('outside the window, first contact ⇒ fly ON TIME and count in pacing', async () => {
    const { deps, enviadas: sent, registrosDePacing: recordsOfPacing } = portasFalsas();

    const decisao = await enviaAvisoForaDoHorario(deps, entry(WEDNESDAY_NIGHT));

    expect(decisao).toEqual({ enviar: true, texto: TEXT });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toBe(TEXT);

    expect(sent[0]?.chave).toBe(
      chaveDoAviso('lead-1', new Date('2026-10-07T21:00:00Z')),
    );

    expect(recordsOfPacing).toHaveLength(1);
  });

  it('inside the window ⇒ DOES NOT warn (the AI responds in turn)', async () => {
    const { deps, enviadas: sent } = portasFalsas();

    const decisao = await enviaAvisoForaDoHorario(deps, entry(WEDNESDAY_OF_MORNING));

    expect(decisao).toEqual({ enviar: false, motivo: 'dentro_da_janela' });
    expect(sent).toHaveLength(0);
  });

  it('second contact in the SAME closed period ⇒ does not repeat', async () => {
    const { deps, enviadas: sent } = portasFalsas();

    const first = await enviaAvisoForaDoHorario(deps, entry(WEDNESDAY_NIGHT));
    const second = await enviaAvisoForaDoHorario(deps, entry(WEDNESDAY_NIGHT));

    const third = await enviaAvisoForaDoHorario(
      deps,
      entry(new Date('2026-10-08T01:03:00Z')),
    );

    expect(first.enviar).toBe(true);
    expect(second).toEqual({ enviar: false, motivo: 'ja_avisado_no_periodo' });
    expect(third).toEqual({ enviar: false, motivo: 'ja_avisado_no_periodo' });
    expect(sent).toHaveLength(1);
  });

  it('NEW period (the window opened and closed again) ⇒ fly again', async () => {
    const { deps, enviadas: sent } = portasFalsas();

    await enviaAvisoForaDoHorario(deps, entry(WEDNESDAY_NIGHT));
    const inDayNext = await enviaAvisoForaDoHorario(deps, entry(THURSDAY_NIGHT));

    expect(inDayNext.enviar).toBe(true);
    expect(sent).toHaveLength(2);
    expect(sent[0]?.chave).not.toBe(sent[1]?.chave);
  });

  it('opt-out (contacts.is_blocked) ⇒ DO NOT receive, not even in the new period', async () => {
    const { deps, enviadas: sent } = portasFalsas({ contato: contact({ isBlocked: true }) });

    const inPeriodOne = await enviaAvisoForaDoHorario(deps, entry(WEDNESDAY_NIGHT));
    const inPeriodTwo = await enviaAvisoForaDoHorario(deps, entry(THURSDAY_NIGHT));

    expect(inPeriodOne).toEqual({ enviar: false, motivo: 'opt_out' });
    expect(inPeriodTwo).toEqual({ enviar: false, motivo: 'opt_out' });
    expect(sent).toHaveLength(0);
  });

  it('human-force is also opt-out (same rule as the sending chain)', async () => {
    const { deps, enviadas: sent } = portasFalsas({ contato: contact({ forceHuman: true }) });

    const decisao = await enviaAvisoForaDoHorario(deps, entry(WEDNESDAY_NIGHT));

    expect(decisao).toEqual({ enviar: false, motivo: 'opt_out' });
    expect(sent).toHaveLength(0);
  });

  it('anonymized holder (LGPD) ⇒ DOES NOT receive', async () => {
    const { deps, enviadas: sent } = portasFalsas({ contato: contact({ isAnonymized: true }) });

    const decisao = await enviaAvisoForaDoHorario(deps, entry(WEDNESDAY_NIGHT));

    expect(decisao).toEqual({ enviar: false, motivo: 'titular_anonimizado' });
    expect(sent).toHaveLength(0);
  });

  it('internal number (organization\'s own connection) ⇒ DOES NOT receive', async () => {
    const { deps, enviadas: sent } = portasFalsas({ ehNumeroInterno: true });

    const decisao = await enviaAvisoForaDoHorario(deps, entry(WEDNESDAY_NIGHT));

    expect(decisao).toEqual({ enviar: false, motivo: 'numero_interno' });
    expect(sent).toHaveLength(0);
  });

  it('sending ceiling reached (pacing vetoed) ⇒ does not send and does not count as sent', async () => {
    const { deps, enviadas: sent, registrosDePacing: recordsOfPacing } = portasFalsas({ pacingLiberado: false });

    const decisao = await enviaAvisoForaDoHorario(deps, entry(WEDNESDAY_NIGHT));

    expect(decisao).toEqual({ enviar: false, motivo: 'pacing:daily_cap' });
    expect(sent).toHaveLength(0);
    expect(recordsOfPacing).toHaveLength(0);
  });

  it('unconfigured text ⇒ does not send invented phrase', async () => {
    const { deps, enviadas: sent } = portasFalsas();

    const withoutText = await enviaAvisoForaDoHorario(
      deps,
      entry(WEDNESDAY_NIGHT, { texto: null }),
    );
    const empty = await enviaAvisoForaDoHorario(
      deps,
      entry(WEDNESDAY_NIGHT, { texto: '   ' }),
    );

    expect(withoutText).toEqual({ enviar: false, motivo: 'sem_configuracao' });
    expect(empty).toEqual({ enviar: false, motivo: 'sem_configuracao' });
    expect(sent).toHaveLength(0);
  });

  it('no service window ⇒ there is no “outside it”', async () => {
    const { deps, enviadas: sent } = portasFalsas();

    const decisao = await enviaAvisoForaDoHorario(
      deps,
      entry(WEDNESDAY_NIGHT, { janela: null }),
    );

    expect(decisao).toEqual({ enviar: false, motivo: 'sem_janela' });
    expect(sent).toHaveLength(0);
  });

  it('no contact read ⇒ does not send to unknown address', () => {
    const decisao = decideAvisoForaDoHorario({
      janela: WINDOW,
      agora: WEDNESDAY_NIGHT,
      texto: TEXT,
      contato: null,
      ehNumeroInterno: false,
      jaAvisado: false,
    });

    expect(decisao).toEqual({ enviar: false, motivo: 'contato_inexistente' });
  });
});

describe('closed period — the "once per period" rule', () => {
  it('starts at the LAST window closing (Wednesday 18:00 BRT)', () => {
    expect(inicioDoPeriodoFechado(WINDOW, WEDNESDAY_NIGHT)).toEqual(
      new Date('2026-10-07T21:00:00Z'),
    );
  });

  it('before today\'s opening, the period is YESTERDAY\'s', () => {

    expect(inicioDoPeriodoFechado(WINDOW, new Date('2026-10-07T10:00:00Z'))).toEqual(
      new Date('2026-10-06T21:00:00Z'),
    );
  });

  it('on the weekend the period starts on Friday, when the window closed', () => {

    expect(inicioDoPeriodoFechado(WINDOW, new Date('2026-10-11T13:00:00Z'))).toEqual(
      new Date('2026-10-09T21:00:00Z'),
    );
  });

  it('two moments from the SAME period, with different seconds, give the SAME key', async () => {
    const first = new Date('2026-10-08T01:03:17.412Z');
    const second = new Date('2026-10-08T01:40:42.900Z');

    expect(inicioDoPeriodoFechado(WINDOW, first)).toEqual(new Date('2026-10-07T21:00:00Z'));
    expect(inicioDoPeriodoFechado(WINDOW, second)).toEqual(new Date('2026-10-07T21:00:00Z'));

    const { deps, enviadas: sent } = portasFalsas();
    await enviaAvisoForaDoHorario(deps, entry(first));
    const repeated = await enviaAvisoForaDoHorario(deps, entry(second));

    expect(repeated).toEqual({ enviar: false, motivo: 'ja_avisado_no_periodo' });
    expect(sent).toHaveLength(1);
  });

  it('each period generates its own key', () => {
    const one = chaveDoAviso('lead-1', new Date('2026-10-07T21:00:00Z'));
    const two = chaveDoAviso('lead-1', new Date('2026-10-08T21:00:00Z'));
    const otherContact = chaveDoAviso('lead-2', new Date('2026-10-07T21:00:00Z'));

    expect(one).not.toBe(two);
    expect(one).not.toBe(otherContact);
    expect(one).toContain('lead-1');
  });
});

describe('text configurable by the organization', () => {
  it('reads filters.business_hours.notice', () => {
    expect(
      lerTextoDoAvisoForaDoHorario({
        filters: { business_hours: { notice: `  ${TEXT}  ` } },
      }),
    ).toBe(TEXT);
  });

  it('the API that saves the version PRESERVES the text (Zod does not discard it)', () => {
    const parsed = versionPatchSchema.safeParse({
      trigger_config: {
        filters: {
          business_hours: {
            timezone: 'America/Sao_Paulo',
            start: '08:00',
            end: '18:00',
            weekdays: [1, 2, 3, 4, 5],
            notice: TEXT,
          },
        },
      },
    });

    expect(parsed.success).toBe(true);
    expect(lerTextoDoAvisoForaDoHorario(parsed.data?.trigger_config)).toBe(TEXT);
  });

  it('empty, absent or with a crooked shape ⇒ null (does not warn, does not invent)', () => {
    expect(lerTextoDoAvisoForaDoHorario(null)).toBeNull();
    expect(lerTextoDoAvisoForaDoHorario({})).toBeNull();
    expect(lerTextoDoAvisoForaDoHorario({ filters: { business_hours: null } })).toBeNull();
    expect(
      lerTextoDoAvisoForaDoHorario({ filters: { business_hours: { notice: '   ' } } }),
    ).toBeNull();
    expect(
      lerTextoDoAvisoForaDoHorario({ filters: { business_hours: { notice: 42 } } }),
    ).toBeNull();
  });
});
