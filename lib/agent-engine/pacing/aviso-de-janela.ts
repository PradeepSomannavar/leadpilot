
import type { Queryable } from '../queue/queue';


export const REF_KIND_JANELA = 'janela_de_envio_fechada';

export interface AvisoDeJanelaInput {
  tenantId: string;
  channelSessionId: string;

  abertura: Date;

  janela: string;

  timezone: string;

  domingoDesligado: boolean;
}


export async function avisarJanelaFechada(
  db: Queryable,
  input: AvisoDeJanelaInput,
): Promise<number> {


  const when = new Intl.DateTimeFormat('sv-SE', {
    timeZone: input.timezone,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(input.abertura);

  const because = input.domingoDesligado
    ? `This number has **sending on Sundays turned off**, and the time window is ${input.janela} (time zone ${input.timezone}).`
    : `This number's sending window is ${input.janela} (time zone ${input.timezone}), and it's closed now.`;

  const whatToDo = input.domingoDesligado
    ? 'If you want the agent to reply on Sundays, turn on "Send on Sundays" in Connections › Anti-ban.'
    : 'There\'s nothing to do: the replies go out on their own when it opens.';

  const { rowCount } = await db.query(
    `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
     -- 'warn', não 'warning': o CHECK de agent_inbox_items.severity só aceita
     -- info|warn|critical, e o valor errado faria o INSERT estourar em runtime —
     -- num caminho fire-and-forget, que engoliria o erro e deixaria o silêncio
     -- invisível de novo, que é exatamente o defeito que este arquivo conserta.
     select $1, 'other', 'warn', $2, $3, $4, $5
     where not exists (
       select 1 from agent_inbox_items
       where organization_id = $1 and ref_kind = $4 and ref_id = $5 and status = 'open'
     )`,
    [
      input.tenantId,
      'The AI\'s replies are waiting for the sending window to open',
      `${because} Whoever writes now gets a reply from ${when}. No message is lost — the turns stay in the queue and go out when it opens. ${whatToDo}`,
      REF_KIND_JANELA,
      input.channelSessionId,
    ],
  );
  return rowCount ?? 0;
}


export async function resolverAvisoDeJanela(
  db: Queryable,
  input: { tenantId: string; channelSessionId: string },
): Promise<number> {
  const { rowCount } = await db.query(
    `update agent_inbox_items
        set status = 'resolved', resolved_at = now()
      where organization_id = $1 and ref_kind = $2 and ref_id = $3 and status = 'open'`,
    [input.tenantId, REF_KIND_JANELA, input.channelSessionId],
  );
  return rowCount ?? 0;
}
