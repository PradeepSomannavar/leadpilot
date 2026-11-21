/** O ÚNICO lugar do sistema que pode conhecer a diferença entre os canais. */
import type { ChannelCapabilities, ChannelProvider, ProviderDeMensagem } from "./types";

export type { ChannelProvider, ChannelCapabilities, ProviderDeMensagem };

/**
 * A matriz descreve o que um canal de MENSAGEM permite — por isso a chave é
 * `ProviderDeMensagem`, não `ChannelProvider`.
 */
export const CHANNEL_CAPABILITIES: Record<ProviderDeMensagem, ChannelCapabilities> = {
  // Auto-restrição: falo quando quiser, mas o WhatsApp me bane se eu abusar.
  waha: {
    freeformOutsideWindow: true,
    requiresTemplates: false,
    // Não há WABA por trás: não existe definição aprovada para gerir.
    canManageTemplates: false,
    banRisk: true,
    minIntervalMs: null,
    voiceNote: "server-convert",
    groups: "full",
    costPerMessage: false,
    alteraMensagemEnviada: true,
    podeReagir: true,
    transmissao: false,
    // É a linha que conversa com um APARELHO pareado: a agenda salva no
    // celular está lá dentro, e o `contacts/all` a devolve paginada (#2736).
    phonebook: true,
    // Status é do WhatsApp com aparelho atrás: só a linha por QR tem o
    // endpoint de publicação. Ver `publishStatus` em `./types`.
    statusUpdates: true,
    // Sem ponte de conversão: a venda desta linha sai pela conexão direta com a Meta
    // (conjunto de dados + token). Declarar `true` ofereceria uma chave que não envia nada.
    reportaConversao: false,
  },
  // Hetero-restrição: não me banem, mas a Meta me proíbe e me cobra.
  meta_cloud: {
    freeformOutsideWindow: false,
    requiresTemplates: true,
    // A Graph API cria e edita definições; o repo hoje só ESPELHA, e é essa
    // lacuna que a capability torna visível em vez de deixar implícita.
    canManageTemplates: true,
    banRisk: false,
    minIntervalMs: 6000,
    voiceNote: "opus-only",
    groups: "limited",
    costPerMessage: true,
    alteraMensagemEnviada: false,
    podeReagir: true,
    transmissao: false,
    // Nenhuma destas linhas conversa com um aparelho pareado — não existe
    // agenda de celular a ler, e dizer `true` aqui seria um botão que só falha.
    phonebook: false,
    // A API oficial não tem endpoint de Status: o gesto só existe no app do
    // WhatsApp, atrás de um aparelho pareado.
    statusUpdates: false,
    // Sem ponte de conversão: a venda desta linha sai pela conexão direta com a Meta
    // (conjunto de dados + token). Declarar `true` ofereceria uma chave que não envia nada.
    reportaConversao: false,
  },
  // Mesma hetero-restrição do canal oficial, por baixo: é um BSP: a WABA é da
  // Meta, os templates são aprovados pela Meta e a janela de 24h é da Meta.
  zernio_social: {
    freeformOutsideWindow: false,
    requiresTemplates: false,
    canManageTemplates: false,
    banRisk: false,
    minIntervalMs: 1000,
    // `none` está MEDIDO, não deduzido. Era `server-convert`, e o agente com
    // "Enviar nota de voz" ligado sintetizava mp3 e mandava pelo provedor numa …
    voiceNote: "none",
    groups: "none",
    costPerMessage: true,
    alteraMensagemEnviada: false,
    podeReagir: false,
    transmissao: false,
    // Nenhuma destas linhas conversa com um aparelho pareado — não existe
    // agenda de celular a ler, e dizer `true` aqui seria um botão que só falha.
    phonebook: false,
    // A API oficial não tem endpoint de Status: o gesto só existe no app do
    // WhatsApp, atrás de um aparelho pareado.
    statusUpdates: false,
    // Sem ponte de conversão: a venda desta linha sai pela conexão direta com a Meta
    // (conjunto de dados + token). Declarar `true` ofereceria uma chave que não envia nada.
    reportaConversao: false,
  },
  zernio: {
    freeformOutsideWindow: false,
    requiresTemplates: true,
    canManageTemplates: true,
    banRisk: false,
    minIntervalMs: 6000,
    voiceNote: "opus-only",
    groups: "limited",
    costPerMessage: true,
    alteraMensagemEnviada: false,
    podeReagir: false,
    // MEDIDO em 16/10/2026 (2 destinatários, entregues em 1 a 3 s): o provedor
    // cria a transmissão, recebe os telefones e manda a todos.
    transmissao: true,
    // Nenhuma destas linhas conversa com um aparelho pareado — não existe
    // agenda de celular a ler, e dizer `true` aqui seria um botão que só falha.
    phonebook: false,
    // A API oficial não tem endpoint de Status: o gesto só existe no app do
    // WhatsApp, atrás de um aparelho pareado.
    statusUpdates: false,
    // O provedor tem a ponte: reporta a venda ao conjunto de dados da Meta pela
    // conversa (`reportConversion` no adapter, `../zernio/conversoes.ts`).
    reportaConversao: true,
  },
  // Parceiro homologado pela Meta que espelha a Cloud API (recorte do #1130):
  // a WABA, a janela de 24h e o custo são da Meta.
  datafy: {
    freeformOutsideWindow: false,
    requiresTemplates: true,
    canManageTemplates: true,
    banRisk: false,
    minIntervalMs: 6000,
    voiceNote: "opus-only",
    groups: "limited",
    costPerMessage: true,
    alteraMensagemEnviada: false,
    podeReagir: false,
    transmissao: false,
    // Nenhuma destas linhas conversa com um aparelho pareado — não existe
    // agenda de celular a ler, e dizer `true` aqui seria um botão que só falha.
    phonebook: false,
    // A API oficial não tem endpoint de Status: o gesto só existe no app do
    // WhatsApp, atrás de um aparelho pareado.
    statusUpdates: false,
    // Sem ponte de conversão: a venda desta linha sai pela conexão direta com a Meta
    // (conjunto de dados + token). Declarar `true` ofereceria uma chave que não envia nada.
    reportaConversao: false,
  },
  /** Bot do Telegram (Bot API, o robô do @BotFather — issue #3440). */
  telegram: {
    freeformOutsideWindow: true,
    requiresTemplates: false,
    canManageTemplates: false,
    banRisk: false,
    minIntervalMs: 1000,
    voiceNote: "none",
    groups: "none",
    costPerMessage: false,
    // Editar e apagar existem na Bot API (`editMessageText`/`deleteMessage`) e
    // ficam para a T2 da issue:
    alteraMensagemEnviada: false,
    // `setMessageReaction` existe na Bot API e também fica para a T2: o
    // adapter da v1 não reage.
    podeReagir: false,
    transmissao: false,
    // Nenhuma destas linhas conversa com um aparelho pareado — não existe
    // agenda de celular a ler, e dizer `true` aqui seria um botão que só falha.
    phonebook: false,
    // Status é do WhatsApp: não existe neste canal.
    statusUpdates: false,
    // A conversão de venda volta à Meta pela conversa de WhatsApp; o robô do
    // Telegram não tem ponte, e `true` ofereceria uma chave que não envia nada.
    reportaConversao: false,
  },
};

/**
 * O que assumir quando o banco NÃO diz qual é o canal — só quando a linha de
 * `channel_sessions` não pôde ser lida (a coluna é `not null default 'waha'` …
 */
export const DEFAULT_CHANNEL_PROVIDER: ChannelProvider = "waha";

/**
 * Constantes nomeadas dos providers. Existem para que nenhum arquivo fora deste
 * módulo precise escrever a string — é o que o `scripts/lint-channels.ts` cobra.
 */
export const CHANNEL_PROVIDER_WAHA: ChannelProvider = "waha";
export const CHANNEL_PROVIDER_META: ChannelProvider = "meta_cloud";
export const CHANNEL_PROVIDER_SOCIAL: ChannelProvider = "zernio_social";
export const CHANNEL_PROVIDER_ZERNIO: ChannelProvider = "zernio";
/**
 * Os canais cuja entrada responde ANTES de processar a mensagem nova — o porquê
 * está em `./inbound.ts`, que o reexporta.
 */
export const CANAIS_QUE_RESPONDEM_ANTES: readonly string[] = [CHANNEL_PROVIDER_ZERNIO];
/** Parceiro que espelha a Cloud API — canal opcional da instalação, desligado por padrão. */
export const CHANNEL_PROVIDER_DATAFY: ChannelProvider = "datafy";
/** Chamada de voz WhatsApp (spec 18). Não transporta mensagem — ver abaixo. */
export const CHANNEL_PROVIDER_WACALLS: ChannelProvider = "wacalls";
/** Bot do Telegram (Bot API, #3440) — canal de mensagem sem telefone. */
export const CHANNEL_PROVIDER_TELEGRAM: ChannelProvider = "telegram";

/**
 * O provider em que o NÚMERO é a conexão: pareado por QR, a linha só vira
 * conexão quando um aparelho lê o código.
 */
export const PROVIDER_EM_QUE_O_NUMERO_E_A_CONEXAO: ChannelProvider = CHANNEL_PROVIDER_WAHA;

/**
 * Os providers por onde MENSAGEM entra e sai — a única lista que responde
 * "este canal serve para conversar?".
 */
export const PROVIDERS_DE_MENSAGEM = [
  "waha",
  "meta_cloud",
  "zernio",
  "zernio_social",
  "datafy",
  // Bot do Telegram (#3440): manda texto sem template a qualquer hora — o robô
  // fala com quem o iniciou.
  "telegram",
] as const satisfies readonly ProviderDeMensagem[];

/** Os providers que alcançam um APARELHO: o endereço é o TELEFONE. */
export const PROVIDERS_DE_TELEFONE = [
  "waha",
  "meta_cloud",
  "zernio",
  "datafy",
] as const satisfies readonly Exclude<(typeof PROVIDERS_DE_MENSAGEM)[number], "zernio_social" | "telegram">[];

/** `true` quando a linha de `channel_sessions` é um canal de mensagem. */
export function transportaMensagem(provider: string | null | undefined): boolean {
  return (PROVIDERS_DE_MENSAGEM as readonly string[]).includes(provider ?? "");
}

/** O canal SABIDAMENTE recusa a nota de voz que o gravador do Inbox produz? */
export function recusaNotaDeVoz(provider: string | null | undefined): boolean {
  if (!transportaMensagem(provider)) return false;
  return CHANNEL_CAPABILITIES[provider as ProviderDeMensagem].voiceNote === "none";
}

/** Os providers que ESTE código conhece e que, sabidamente, não conversam. */
export const PROVIDERS_SEM_MENSAGEM = ["wacalls"] as const;

/**
 * Erro de COMPILAÇÃO enquanto sobrar provider fora das duas listas. Provider
 * novo obriga a decidir se ele conversa — esquecer não é uma opção disponível.
 */
type ProviderNaoClassificado = Exclude<
  ChannelProvider,
  (typeof PROVIDERS_DE_MENSAGEM)[number] | (typeof PROVIDERS_SEM_MENSAGEM)[number]
>;
const _todoProviderFoiClassificado: ProviderNaoClassificado extends never ? true : never = true;
void _todoProviderFoiClassificado;

/** `true` só para provider conhecido cuja natureza não é mensagem. */
export function canalConhecidoSemMensagem(provider: string | null | undefined): boolean {
  return (PROVIDERS_SEM_MENSAGEM as readonly string[]).includes(provider ?? "");
}

/** Canais que escrevem livre e mesmo assim NÃO fazem campanha. */
const PROVIDERS_SEM_CAMPANHA = ["telegram"] as const satisfies readonly ProviderDeMensagem[];

/** O canal de campanha por E-MAIL (#3441, fatia E2a). */
export const CANAL_DE_CAMPANHA_EMAIL = "email";

/** O que uma campanha pode mandar por um canal. `null` = por este canal não há campanha. */
export type ModoDeCampanha = "text" | "template" | "email";

/**
 * Como uma CAMPANHA fala por este canal: texto livre (`text`), modelo aprovado
 * (`template`), assunto + corpo (`email`) ou não fala (`null`).
 */
export function modoDeCampanhaDoCanal(
  provider: string | null | undefined,
): ModoDeCampanha | null {
  // Antes de `transportaMensagem`: e-mail não transporta mensagem de conversa,
  // e é justamente por isso que a pergunta anterior responderia `false` para ele.
  if (provider === CANAL_DE_CAMPANHA_EMAIL) return "email";
  if (!transportaMensagem(provider)) return null;
  if ((PROVIDERS_SEM_CAMPANHA as readonly string[]).includes(provider ?? "")) return null;
  try {
    const caps = capabilitiesOf(provider as ProviderDeMensagem);
    if (caps.freeformOutsideWindow) return "text";
    if (caps.requiresTemplates) return "template";
    return null;
  } catch {
    return null;
  }
}

/**
 * O canal corre risco de banimento por volume (número por QR)? É o que liga o
 * aquecimento e o teto anti-ban do ritmo. Desconhecido responde `true`:
 */
export function canalTemRiscoDeBanimento(provider: string | null | undefined): boolean {
  if (!transportaMensagem(provider)) return true;
  try {
    return capabilitiesOf(provider as ProviderDeMensagem).banRisk;
  } catch {
    return true;
  }
}

/**
 * O provedor deste número faz a transmissão (a lista inteira de uma vez, com o
 * relatório por destinatário)? Liga a terceira velocidade da campanha. …
 */
export function canalTemTransmissao(provider: string | null | undefined): boolean {
  if (!transportaMensagem(provider)) return false;
  try {
    return capabilitiesOf(provider as ProviderDeMensagem).transmissao;
  } catch {
    return false;
  }
}

export function capabilitiesOf(provider: ChannelProvider): ChannelCapabilities {
  const caps = CHANNEL_CAPABILITIES[provider as ProviderDeMensagem];
  // Fail-closed: provider fora da matriz não herda o default do WAHA. O tipo
  // barra em compilação; isto barra o que vem do banco em runtime.
  if (!caps) throw new Error(`unknown_channel_provider: ${provider}`);
  return caps;
}
