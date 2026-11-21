/** O silêncio da janela anti-ban deixa de ser invisível. */
import type { Queryable } from '../queue/queue';

/** O `ref_kind` que identifica este aviso — a chave de dedup e de resolução. */
export const REF_KIND_JANELA = 'janela_de_envio_fechada';

export interface AvisoDeJanelaInput {
  tenantId: string;
  channelSessionId: string;
  /** Quando a janela reabre — o que o operador precisa saber para decidir se age. */
  abertura: Date;
  /** `7h-22h`, para o corpo dizer QUAL janela está em vigor. */
  janela: string;
  /** O fuso em que a janela é lida; sem ele "22h" é ambíguo. */
  timezone: string;
  /**
   * O domingo está desligado para este canal? Muda a AÇÃO de quem lê: se sim, há
   * um botão a virar em Conexões › Anti-ban;
   */
  domingoDesligado: boolean;
}

/**
 * Abre o aviso de "as respostas estão esperando a janela abrir", uma vez por
 * canal enquanto durar o silêncio.
 */
export async function avisarJanelaFechada(
  db: Queryable,
  input: AvisoDeJanelaInput,
): Promise<number> {
  // `sv-SE` e não `pt-BR`: o corpo do aviso é PERSISTIDO, e o produto tem duas
  // línguas — uma data gravada em português apareceria assim para quem escolheu …
  const quando = new Intl.DateTimeFormat('sv-SE', {
    timeZone: input.timezone,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(input.abertura);

  const porque = input.domingoDesligado
    ? `This number has **sending on Sundays turned off**, and the time window is ${input.janela} (time zone ${input.timezone}).`
    : `This number's sending window is ${input.janela} (time zone ${input.timezone}), and it's closed now.`;

  const oQueFazer = input.domingoDesligado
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
      `${porque} Whoever writes now gets a reply from ${quando}. No message is lost — the turns stay in the queue and go out when it opens. ${oQueFazer}`,
      REF_KIND_JANELA,
      input.channelSessionId,
    ],
  );
  return rowCount ?? 0;
}

/**
 * Fecha o aviso quando a janela volta a estar aberta. Chamado no turno que
 * PASSA pelo gate — é onde se sabe, sem adivinhar, que o silêncio acabou.
 */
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
