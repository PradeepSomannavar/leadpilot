/** Quem é o dono da agenda que acabou de ser autorizada — e em que fuso ela vive. */

const ENDERECO_DO_PRIMARIO = "https://www.googleapis.com/calendar/v3/calendars/primary";
const PRAZO_MS = 10_000;

export interface ContaDaAgenda {
  /** O id do calendário primário, que é o e-mail da conta. */
  email: string;
  /** IANA. `doEventoDoGoogle` precisa dele para ler evento de dia inteiro. */
  fuso: string | null;
}

export type LeituraDaConta =
  | { ok: true; conta: ContaDaAgenda }
  /** `erro` é o objeto cru do Google — passe a `classificarErroDoGoogle`. */
  | { ok: false; erro: unknown; detalhe: string };

export async function contaDaAgendaPrimaria(accessToken: string): Promise<LeituraDaConta> {
  let resposta: Response;
  try {
    resposta = await fetch(ENDERECO_DO_PRIMARIO, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(PRAZO_MS),
      cache: "no-store",
    });
  } catch (erro) {
    return { ok: false, erro, detalhe: erro instanceof Error ? erro.message : String(erro) };
  }

  let bruto: unknown;
  try {
    bruto = await resposta.json();
  } catch {
    return {
      ok: false,
      erro: { status: resposta.status },
      detalhe: `HTTP ${resposta.status} with unreadable body`,
    };
  }

  if (!resposta.ok) {
    // O corpo cru do Google (`{ error: { code, errors[] } }`) vai inteiro para
    // quem classifica — é a forma que `classificarErroDoGoogle` aprendeu a ler …
    return { ok: false, erro: bruto, detalhe: `HTTP ${resposta.status}` };
  }

  const corpo = typeof bruto === "object" && bruto !== null ? (bruto as Record<string, unknown>) : {};
  const email = typeof corpo.id === "string" ? corpo.id.trim() : "";
  if (!email) {
    // Sem o e-mail não dá para gravar a conexão: ele é parte da chave única, e
    // gravar com string vazia faria duas contas diferentes colidirem numa só.
    return { ok: false, erro: bruto, detalhe: "primary calendar without `id`" };
  }

  const fuso = typeof corpo.timeZone === "string" && corpo.timeZone.trim() ? corpo.timeZone.trim() : null;
  return { ok: true, conta: { email, fuso } };
}
