/**
 * O QUE UMA FALHA DE ENVIO PELO NÚMERO OFICIAL QUER DIZER — E DE QUEM ELA É.
 *
 * Uma campanha manda o mesmo modelo para centenas de pessoas. Uma falha pode ser
 * DA PESSOA (ela desligou o marketing da empresa, não tem WhatsApp, a plataforma
 * limitou quantas promoções ela recebe) — e aí a campanha segue para a próxima —
 * ou do ENVIO INTEIRO (o modelo foi pausado, o número foi restringido, falta o
 * pagamento da conta) — e aí cada envio seguinte é a mesma falha repetida, com o
 * número perdendo qualidade a cada uma. A segunda pausa a campanha.
 *
 * O código vem de dois lugares, e os dois chegam aqui:
 *   - do webhook de status: o oficial direto grava o número em `error_code`
 *     (`"131050"`); o parceiro grava `error_code = <rótulo do adapter>` e o
 *     número no começo de `error_message` (`"131050 — título — explicação"`);
 *   - da recusa síncrona do envio: o adapter marca `[plataforma:131050]` no
 *     texto, ou o envio de modelo põe o código depois do prefixo do canal
 *     (`<canal>_132000: …`, `meta/send-template-for-session.ts`), ou o código
 *     do próprio parceiro (`INVALID_TEMPLATE_PARAMS`,
 *     `message_allowance_exceeded`), ou a recusa do pré-voo deste sistema
 *     (`template_not_approved`).
 *
 * Fontes (lidas em 15/10/2026):
 *   https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
 *   https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/per-user-limits
 *   https://docs.zernio.com/messages/create-inbox-conversation
 *
 * Nada aqui re-tenta: mandar duas vezes é pior que não mandar (doutrina do
 * `recover-stuck-messages`). A frase diz quando vale tentar de novo.
 *
 * Puro e sem I/O — a tela e o despacho importam daqui.
 */

/** Códigos que valem para o ENVIO INTEIRO: insistir só repete a falha. */
const DO_ENVIO_INTEIRO = new Set([
  // Modelo pausado ou desativado por qualidade.
  "132015",
  "132016",
  // Modelo inexistente, parâmetros fora do contrato, formato recusado.
  "132000",
  "132001",
  "132005",
  "132007",
  "132012",
  // Número restrito por spam, conta bloqueada, pagamento, marketing desligado na API.
  "131048",
  "131031",
  "368",
  "131042",
  "131063",
  "131064",
  // Recusas do parceiro antes de sair (nada foi enviado) e cota de mensagens dele.
  "INVALID_TEMPLATE_PARAMS",
  "INVALID_TEMPLATE_HEADER",
  "INVALID_TEMPLATE_BUTTON_PARAM",
  "TEMPLATE_REQUIRED",
  "message_allowance_exceeded",
  // Recusa do pré-voo deste sistema (`conferirDefinicao`).
  "template_not_approved",
]);

const CODIGO_MARCADO = /\[plataforma:([A-Za-z0-9_]+)\]/;
const CODIGO_NO_COMECO = /^\s*(\d{2,6})\b/;
const CODIGO_DEPOIS_DO_CANAL = /^\s*[a-z]+_(\d{1,6}):/;
const CODIGO_DO_PARCEIRO =
  /\b(INVALID_TEMPLATE_PARAMS|INVALID_TEMPLATE_HEADER|INVALID_TEMPLATE_BUTTON_PARAM|TEMPLATE_REQUIRED|message_allowance_exceeded)\b/;
const CODIGO_DO_PRE_VOO = /^(template_not_approved|template_missing_values)\b/;

/**
 * O código que explica a falha, ou `null` quando ela não traz nenhum.
 *
 * A ordem importa: o marcador explícito ganha de um número solto, porque a
 * recusa síncrona começa pelo status HTTP (`400 …`) e ler esse 400 como código
 * da plataforma seria ler o envelope em vez da carta.
 */
export function codigoDaPlataforma(
  errorCode: string | null | undefined,
  errorMessage: string | null | undefined,
): string | null {
  const codigo = (errorCode ?? "").trim();
  if (/^\d{2,6}$/.test(codigo)) return codigo;
  const texto = errorMessage ?? "";
  const marcado = CODIGO_MARCADO.exec(texto);
  if (marcado) return marcado[1]!;
  const preVoo = CODIGO_DO_PRE_VOO.exec(texto);
  if (preVoo) return preVoo[1]!;
  const doParceiro = CODIGO_DO_PARCEIRO.exec(texto);
  if (doParceiro) return doParceiro[1]!;
  const depoisDoCanal = CODIGO_DEPOIS_DO_CANAL.exec(texto);
  if (depoisDoCanal) return depoisDoCanal[1]!;
  const noComeco = CODIGO_NO_COMECO.exec(texto);
  if (noComeco) return noComeco[1]!;
  return null;
}

/**
 * A recusa do envio como o adapter oficial a grava, debaixo do código genérico
 * dele: `<prefixo do canal>_<código>: <texto do provedor>`. Vale para o ENVIO DE
 * MODELO (`meta/send-template-for-session.ts`, o `api_error`) e também para o
 * TEXTO LIVRE (`adapters/meta-cloud.ts`, `send`), que grava o mesmo prefixo — o
 * nome da função é do primeiro caso, o leitor serve aos dois. O código tem de 1 a
 * 6 dígitos: a plataforma tem códigos de um dígito (`4`, limite de pedidos).
 * `erro` é a recusa SEM código, e só nasce de um defeito NOSSO ao montar os
 * parâmetros do modelo (`buildComponents` em `meta/send-template.ts`) — nada saiu.
 * E `template_missing:` / `template_stale:` são a conferência contra o espelho.
 *
 * O texto do provedor sai cortado em 300 caracteres, o mesmo teto de `fraseDaFalha`.
 *
 * `codigoDaPlataforma` não lê este prefixo — e ensiná-lo mudaria também quando a
 * campanha pausa (`falhaDoEnvioInteiro`), que é decisão de outro conserto. Quem
 * só quer a FRASE (a tela da conversa) lê os dois.
 */
const RECUSA_DO_MODELO = /^(?:[a-z]+_(\d{1,6}|erro)|(template_missing|template_stale)):\s*/;

export function recusaDoEnvioDeModelo(
  errorMessage: string | null | undefined,
): { codigo: string; textoDoProvedor: string } | null {
  const texto = (errorMessage ?? "").trim();
  const achado = RECUSA_DO_MODELO.exec(texto);
  if (!achado) return null;
  return { codigo: (achado[1] ?? achado[2])!, textoDoProvedor: texto.slice(achado[0].length).slice(0, 300) };
}

/** `true` quando a falha vale para todos os envios seguintes, não só para esta pessoa. */
export function falhaDoEnvioInteiro(codigo: string | null): boolean {
  return codigo !== null && DO_ENVIO_INTEIRO.has(codigo);
}

/**
 * O provedor ou a plataforma pediram para DESACELERAR: a mensagem não saiu e
 * não tem defeito nenhum — sai de novo daqui a pouco.
 *
 *   - `130429`: a plataforma, no limite de mensagens por segundo do número;
 *   - `429` do provedor intermediado (`rate_limited`): a janela de requisições
 *     por minuto da equipe (60, 600 ou 1.200, pelo número de contas).
 *
 * `131056` (muitas para a MESMA pessoa) não entra: é por destinatário, e o
 * adaptador já o devolve como fila (`zernio_throttled`).
 */
export function ehLimiteDeVelocidade(codigo: string | null, mensagem: string | null | undefined): boolean {
  if (codigo === "130429") return true;
  const texto = mensagem ?? "";
  return /\brate_limited\b/i.test(texto) || /^zernio_[a-z_]+: 429\b/.test(texto);
}

/**
 * A frase para quem opera, por código. Em português: a tela traduz na borda
 * (`t()`), como todo texto do produto. Código sem frase própria cai no texto
 * cru que a plataforma mandou — melhor que um "erro desconhecido".
 *
 * Exportada para a tela escrever `t(FRASES_DA_PLATAFORMA[codigo] as string)`: é a
 * forma que a cerca de i18n desembrulha para cobrar o espanhol de cada frase.
 */
export const FRASES_DA_PLATAFORMA: Record<string, string> = {
  "131050": "The person turned off this company's marketing messages on WhatsApp. Don't try again.",
  "131049":
    "WhatsApp limited how many promotions this person receives. You can try again after 24 hours.",
  "131026": "Couldn't deliver: the number doesn't have WhatsApp or the app is outdated.",
  "130472": "The person is part of a WhatsApp experiment that doesn't receive this message. No charge was made.",
  "131021": "The recipient is the sending number itself.",
  "131047": "More than 24 hours have passed since the customer's last message: outside the window, only an approved template.",
  "131056": "Too many messages in a row to the same person. Wait a few minutes.",
  "130429": "The number reached the per-second sending limit. Try again in a moment.",
  "132015": "The template was paused by the platform for low quality.",
  "132016": "The template was disabled by the platform.",
  "132000": "The values sent don't match the template's variables.",
  "132001": "The template doesn't exist on this number in this language.",
  "132005": "The template text with the values became too long.",
  "132007": "The content violates the platform's template policy.",
  "132012": "The format of a value doesn't match the template (for example, the header image link is missing).",
  "131048": "The number was restricted by the platform due to spam reports.",
  "131031": "The number's account is blocked on the platform.",
  "368": "The number's account is temporarily blocked for violating the policies.",
  "131042": "There's a problem with the account's payment on the platform.",
  "131063": "Marketing messages are disabled for this account in the API.",
  "131064": "The template was recategorized by the platform.",
  INVALID_TEMPLATE_PARAMS: "Values are missing for the template's variables. Nothing was sent.",
  INVALID_TEMPLATE_HEADER: "The template header doesn't match (media type or link). Nothing was sent.",
  INVALID_TEMPLATE_BUTTON_PARAM: "A button value doesn't match the template. Nothing was sent.",
  TEMPLATE_REQUIRED: "The send needs an approved template.",
  message_allowance_exceeded:
    "The number provider's monthly message quota ran out. Add a payment method there.",
  template_not_approved: "The template isn't approved on the platform right now.",
  template_missing_values: "A template variable's value is missing for this contact.",
  // A conferência contra o espelho (`send-template-for-session.ts`), não a plataforma.
  template_missing: "This template isn't in the number's template list. Sync it in Connections, on the Templates tab.",
  template_stale: "The template changed on the platform after it was configured. Configure the sending again.",
  // Acesso e limite da aplicação: a recusa do envio (`<canal>_190: …`) traz estes
  // códigos, e aqui a conexão está de fato quebrada — a frase manda a Conexões.
  "190": "Access to the Official WhatsApp expired or was revoked. Reconnect the number in Connections.",
  "10": "Permission for this send is missing on the Official WhatsApp. Review the number's permissions in Connections.",
  "200": "Permission for this send is missing on the Official WhatsApp. Review the number's permissions in Connections.",
  "4": "The connection with the Official WhatsApp reached its request limit for now. Try again later.",
};

export function fraseDaFalha(codigo: string | null, textoCru: string | null | undefined): string | null {
  if (codigo !== null && Object.hasOwn(FRASES_DA_PLATAFORMA, codigo)) return FRASES_DA_PLATAFORMA[codigo]!;
  const cru = (textoCru ?? "").trim();
  return cru === "" ? null : cru.slice(0, 300);
}

/**
 * A ESPERA QUE O CANAL PEDIU antes de tentar de novo.
 *
 * O provedor intermediado responde `429` com `Retry-After` quando a plataforma
 * limita a conta (changelog de 25/09/2026; OpenAPI v1.370.0, `sendInboxMessage`:
 * "Seconds until the upstream quota resets"). O adapter carimba os segundos no
 * texto do erro (`[espera:30s]`), como já carimba `[plataforma:NNN]`, e quem
 * reagenda o envio lê daqui — o número atravessa o seam sem que o envio precise
 * saber de qual canal veio.
 */
const MARCA_DE_ESPERA = /\[espera:(\d{1,6})s\]/;

export function marcaDeEspera(segundos: number | null): string {
  return segundos !== null && Number.isFinite(segundos) && segundos > 0 ? ` [espera:${Math.ceil(segundos)}s]` : "";
}

/** Em milissegundos; `null` quando o canal não pediu espera nenhuma. */
export function esperaPedidaPeloCanal(erro: string | null | undefined): number | null {
  const achado = MARCA_DE_ESPERA.exec(erro ?? "");
  return achado ? Number(achado[1]) * 1000 : null;
}

/** `Retry-After` em segundos — número ou data HTTP. `null` quando ausente ou ilegível. */
export function segundosDoRetryAfter(valor: string | null | undefined, agora: number = Date.now()): number | null {
  const bruto = (valor ?? "").trim();
  if (bruto === "") return null;
  if (/^\d+$/.test(bruto)) return Number(bruto);
  const quando = Date.parse(bruto);
  if (Number.isNaN(quando)) return null;
  return Math.max(0, Math.ceil((quando - agora) / 1000));
}
