/**
 * O mapa de desfechos de um erro do Google — a tabela que decide o
 * comportamento do sistema inteiro.
 */

import type { SituacaoDaConexao } from "@/lib/agenda/tipos";

/** Qual chamada falhou. Muda o significado de `404` e de `410`. */
export type OperacaoNoGoogle =
  | "criar"
  | "atualizar"
  | "apagar"
  | "listar"
  | "sincronizar"
  | "disponibilidade"
  | "token";

export type DesfechoDoGoogle =
  /** O humano precisa reconectar a agenda. Nenhum retry resolve. */
  | "reautenticar"
  /** Cota/limite: esperar e tentar de novo, com folga crescente. */
  | "recuar"
  /** Credencial válida, mas sem direito sobre este calendário. */
  | "sem_permissao"
  /** O evento não está mais lá — nossa referência ficou órfã. */
  | "evento_sumiu"
  /**
   * O CALENDÁRIO não existe ou a conta perdeu acesso a ele.
   *
   * Separado de `evento_sumiu` porque o conserto é outro: aqui não há o que
   * reconciliar, a pessoa precisa reconectar (ou o calendário foi apagado no
   * Google). Enquanto os dois eram o mesmo desfecho, um 404 de criação mandava
   * quem lia procurar um evento que nunca existiu.
   */
  | "calendario_sumiu"
  /** O `syncToken` morreu: limpar e ressincronizar a agenda inteira. */
  | "ressincronizar"
  /** O estado desejado já vale. Não é falha. */
  | "ja_esta_feito"
  /** Passageiro (5xx, rede). Tentar de novo mais tarde. */
  | "transitorio"
  /** Repetir não muda nada. Precisa de conserto humano ou de código. */
  | "permanente";

export interface ClassificacaoDoErro {
  desfecho: DesfechoDoGoogle;
  /** HTTP, quando havia. `null` em falha de rede. */
  status: number | null;
  /** O `reason` do Google (`rateLimitExceeded`, `notFound`, `invalid_grant`…). */
  motivo: string | null;
  /** Só quando o Google mandou `Retry-After` em segundos. */
  esperarSegundos: number | null;
  /** Frase curta para gravar em `google_sync_error` e mostrar a quem opera. */
  mensagem: string;
}

/** Cota estourada — o Google usa 403 para isto, não só 429. */
const MOTIVOS_DE_COTA = new Set([
  "ratelimitexceeded",
  "userratelimitexceeded",
  "quotaexceeded",
  "dailylimitexceeded",
]);

/** O app OAuth da instalação está errado — reconectar não conserta. */
const MOTIVOS_DE_APP_ERRADO = new Set(["invalid_client", "unauthorized_client", "redirect_uri_mismatch"]);

function ehNumero(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function comoObjeto(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
}

/** O status HTTP, de onde quer que ele esteja. */
function extrairStatus(erro: unknown): number | null {
  const e = comoObjeto(erro);
  if (!e) return null;
  if (ehNumero(e.code)) return e.code;
  if (ehNumero(e.status)) return e.status;
  if (ehNumero(e.statusCode)) return e.statusCode;

  // O corpo CRU do Google, entregue direto por `await res.json()`.
  const erroNoTopo = comoObjeto(e.error);
  if (erroNoTopo && ehNumero(erroNoTopo.code)) return erroNoTopo.code;

  const resposta = comoObjeto(e.response);
  if (resposta && ehNumero(resposta.status)) return resposta.status;

  const dados = resposta ? comoObjeto(resposta.data) : null;
  const erroDoCorpo = dados ? comoObjeto(dados.error) : null;
  if (erroDoCorpo && ehNumero(erroDoCorpo.code)) return erroDoCorpo.code;

  return null;
}

/** Todos os `reason` que o erro carrega, em minúsculas, sem repetir. */
function extrairMotivos(erro: unknown): string[] {
  const achados: string[] = [];
  const e = comoObjeto(erro);
  if (!e) return achados;

  const empilhar = (v: unknown) => {
    if (typeof v === "string" && v.trim()) achados.push(v.trim().toLowerCase());
  };

  const listaDeReasons = (v: unknown) => {
    if (!Array.isArray(v)) return;
    for (const item of v) {
      const i = comoObjeto(item);
      if (i) empilhar(i.reason);
    }
  };

  // `{ error: "invalid_grant" }` — o formato do endpoint de token, em que
  // `error` é STRING.
  empilhar(e.error);
  // …e `{ error: { code, errors[], status } }` — o corpo cru da API, em que
  // `error` é OBJETO.
  const erroNoTopo = comoObjeto(e.error);
  if (erroNoTopo) {
    empilhar(erroNoTopo.status);
    listaDeReasons(erroNoTopo.errors);
  }
  // `code` só entra como motivo quando NÃO é status (ECONNRESET, ETIMEDOUT…).
  if (typeof e.code === "string") empilhar(e.code);
  listaDeReasons(e.errors);

  const resposta = comoObjeto(e.response);
  const dados = resposta ? comoObjeto(resposta.data) : null;
  if (dados) {
    empilhar(dados.error);
    const erroDoCorpo = comoObjeto(dados.error);
    if (erroDoCorpo) {
      empilhar(erroDoCorpo.status);
      listaDeReasons(erroDoCorpo.errors);
    }
  }

  // O corpo CRU da recusa quando quem lançou foi o TRANSPORTE da agenda:
  const corpoDaRecusa = comoObjeto(e.corpo);
  if (corpoDaRecusa) {
    const antes = achados.length;
    empilhar(corpoDaRecusa.error);
    const erroDaRecusa = comoObjeto(corpoDaRecusa.error);
    if (erroDaRecusa) listaDeReasons(erroDaRecusa.errors);
    listaDeReasons(corpoDaRecusa.errors);
    if (erroDaRecusa) empilhar(erroDaRecusa.status);
    const doCorpo = achados.splice(antes).filter((m) => /^[a-z_]{1,64}$/.test(m));
    achados.push(...doCorpo);
  }

  // A mensagem entra por último e só serve para os motivos que o Google manda
  // em texto puro na renovação de token — `googleapis` copia `invalid_grant` …
  if (typeof e.message === "string") {
    const m = e.message.toLowerCase();
    for (const conhecido of ["invalid_grant", ...MOTIVOS_DE_APP_ERRADO]) {
      if (m.includes(conhecido)) achados.push(conhecido);
    }
  }

  return [...new Set(achados)];
}

/** `Retry-After`, quando veio em segundos. */
function extrairRetryAfter(erro: unknown): number | null {
  const e = comoObjeto(erro);
  const resposta = e ? comoObjeto(e.response) : null;
  const cabecalhos: unknown = resposta?.headers;
  if (!cabecalhos) return null;

  let bruto: unknown = null;
  if (typeof (cabecalhos as Headers).get === "function") {
    bruto = (cabecalhos as Headers).get("retry-after");
  } else {
    const obj = comoObjeto(cabecalhos);
    if (obj) {
      const chave = Object.keys(obj).find((k) => k.toLowerCase() === "retry-after");
      bruto = chave ? obj[chave] : null;
    }
  }

  if (bruto === null || bruto === undefined) return null;
  const segundos = Number(bruto);
  return Number.isFinite(segundos) && segundos >= 0 ? Math.ceil(segundos) : null;
}

const FRASE: Record<DesfechoDoGoogle, string> = {
  reautenticar: "the Google calendar lost authorization — it needs reconnecting",
  recuar: "Google asked to slow down (usage limit)",
  sem_permissao: "no write permission on this calendar",
  evento_sumiu: "the event no longer exists on Google",
  calendario_sumiu: "the Google calendar no longer exists, or the account lost access to it",
  ressincronizar: "incremental sync expired — start over from scratch",
  ja_esta_feito: "Google was already in the desired state",
  transitorio: "temporary Google failure — try again",
  permanente: "Google refused and repeating won't change the result",
};

/**
 * O motivo casa quando o CÓDIGO está no INÍCIO dele — igualdade exata perdia a
 * descrição que vem junto (#2384).
 */
function casouPorPrefixo(motivo: string, codigo: string): boolean {
  if (motivo === codigo) return true;
  if (!motivo.startsWith(codigo)) return false;
  const resto = motivo.slice(codigo.length);
  return resto.startsWith(":") || resto.startsWith(" ");
}

export function classificarErroDoGoogle(erro: unknown, operacao: OperacaoNoGoogle): ClassificacaoDoErro {
  const status = extrairStatus(erro);
  const motivos = extrairMotivos(erro);
  const esperarSegundos = extrairRetryAfter(erro);
  const primeiroMotivo = motivos[0] ?? null;

  const temAlgum = (codigos: readonly string[]) =>
    motivos.some((motivo) => codigos.some((codigo) => casouPorPrefixo(motivo, codigo)));
  const tem = (nome: string) => temAlgum([nome]);
  const temCota = temAlgum([...MOTIVOS_DE_COTA]);
  const temAppErrado = temAlgum([...MOTIVOS_DE_APP_ERRADO]);

  const desfecho: DesfechoDoGoogle = (() => {
    // O app OAuth da instalação está mal configurado. Vem antes de tudo porque
    // o status é 400/401 e mandaria o dono para uma tela de reconexão que não …
    if (temAppErrado) return "permanente";
    if (tem("invalid_grant")) return "reautenticar";
    // O Google nomeia este caso: o `syncToken` morreu. Vale mais que o status,
    // porque é a única leitura possível dele.
    if (tem("fullsyncrequired")) return "ressincronizar";

    if (status === 401) return "reautenticar";
    if (status === 429) return "recuar";
    if (status === 403) return temCota ? "recuar" : "sem_permissao";

    // ⚠️ O 404 TEM TRÊS LEITURAS, e tratá-lo como uma só foi o que fez a VPS do
    // dono registrar `evento_sumiu` três vezes para eventos que NUNCA existiram.
    if ((status === 404 || status === 410) && comoObjeto(erro)?.alvo === "calendario")
      return "calendario_sumiu";
    if (status === 404) {
      if (operacao === "apagar") return "ja_esta_feito";
      if (operacao === "criar") return "calendario_sumiu";
      return "evento_sumiu";
    }
    if (status === 410) {
      if (operacao === "apagar") return "ja_esta_feito";
      if (operacao === "listar" || operacao === "sincronizar") return "ressincronizar";
      return "evento_sumiu";
    }

    if (status !== null && status >= 500) return "transitorio";
    // Sem status é falha de rede (DNS, conexão cortada, timeout): o Google
    // nunca respondeu, então nada foi decidido do lado de lá.
    if (status === null) return "transitorio";
    return "permanente";
  })();

  const detalhe = primeiroMotivo ? ` (${primeiroMotivo})` : "";
  const numero = status !== null ? `HTTP ${status}` : "without a reply";
  return {
    desfecho,
    status,
    motivo: primeiroMotivo,
    esperarSegundos,
    mensagem: `${FRASE[desfecho]} — ${numero}${detalhe}`,
  };
}

/** O estado da conexão é o vocabulário da entrega — **não uma lista minha**. */
export type { SituacaoDaConexao } from "@/lib/agenda/tipos";

/**
 * Em que estado este desfecho deixa a agenda conectada — e, com isso, se ela
 * continua contando como fonte de conflito.
 */
export function estadoDaConexaoApos(desfecho: DesfechoDoGoogle): SituacaoDaConexao | null {
  switch (desfecho) {
    case "reautenticar":
      return "token_expired";
    case "sem_permissao":
      return "scope_missing";
    case "permanente":
      return "error";
    case "ja_esta_feito":
      return "healthy";
    // O Google mandou desacelerar. O estado existe no banco e é diferente de
    // "quebrada": a conexão está boa, só não pode ser consultada agora.
    case "recuar":
      return "rate_limited";
    // O CALENDÁRIO sumiu, e isso É sobre a conexão — ao contrário de um evento
    // órfão, que é caso isolado.
    case "calendario_sumiu":
      return "error";
    case "transitorio":
    case "ressincronizar":
    case "evento_sumiu":
      return null;
  }
}

/** ⚠️ AQUI MORAVA `contaComoConflito`, E ELA FOI APAGADA — DECISÃO 23. */

/** Vale tentar de novo sozinho? */
export function deveTentarDeNovo(desfecho: DesfechoDoGoogle): boolean {
  return desfecho === "recuar" || desfecho === "transitorio" || desfecho === "ressincronizar";
}
