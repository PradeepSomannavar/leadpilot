/** O número oficial conectado com UM CLIQUE, pela conta do provedor DA INSTALAÇÃO. */
import { z } from "zod";

import { socialRequest as pedirAoProvedor, SocialError as ErroDoProvedor } from "../social/client";

export { ErroDoProvedor };

/**
 * Os eventos que a assinatura de cada número recebe. É a lista que o número
 * oficial em produção já usa (medido numa instalação real em 20/10/2026) …
 */
export const EVENTOS_DO_WEBHOOK = [
  "message.received",
  "message.sent",
  "message.delivered",
  "message.read",
  "message.failed",
  "message.edited",
  "message.deleted",
  "reaction.received",
  "account.connected",
  "account.disconnected",
  "whatsapp.number.activated",
  "whatsapp.number.declined",
  "whatsapp.number.suspended",
  "whatsapp.number.reactivated",
  "whatsapp.number.released",
  "whatsapp.number.kyc_submitted",
  "whatsapp.number.verification_required",
  "whatsapp.number.action_required",
  "whatsapp.template.status_updated",
  "whatsapp.template.category_updated",
] as const;

/** Id do provedor: 24 hex. Tudo o que volta pela URL passa por aqui antes de ir a uma chamada. */
export const ID_DO_PROVEDOR = /^[a-f0-9]{24}$/;

/**
 * Nome do perfil: a marca da INSTALAÇÃO, o nome da organização e o id dela —
 * único no time (o provedor recusa nome repetido com 409) mesmo com duas …
 */
export function nomeDoPerfil(org: { id: string; nome: string; marca?: string | null }): string {
  const nome = org.nome.trim().replace(/\s+/g, " ").slice(0, 40) || "Organization";
  const marca = (org.marca ?? "").trim().replace(/\s+/g, " ").slice(0, 30);
  return marca ? `${marca} · ${nome} · ${org.id}` : `${nome} · ${org.id}`;
}

const perfisSchema = z.object({
  profiles: z.array(z.object({ _id: z.string(), name: z.string() })),
});

/** O perfil desta organização no provedor: o já gravado, ou um novo. */
export async function garantirPerfil(
  chave: string,
  org: { id: string; nome: string; marca?: string | null; perfilGravado: string | null },
): Promise<string> {
  const perfis = perfisSchema.parse(await pedirAoProvedor(chave, "profiles")).profiles;
  if (org.perfilGravado && perfis.some((p) => p._id === org.perfilGravado))
    return org.perfilGravado;
  const nome = nomeDoPerfil(org);
  const daOrganizacao = (p: { name: string }) => p.name.endsWith(` · ${org.id}`);
  const existente = perfis.find(daOrganizacao);
  if (existente) return existente._id;
  try {
    const criado = z
      .object({ profile: z.object({ _id: z.string() }) })
      .parse(await pedirAoProvedor(chave, "profiles", { name: nome }));
    return criado.profile._id;
  } catch (erro) {
    if (!(erro instanceof ErroDoProvedor && erro.upstreamStatus === 409)) throw erro;
    const achado = perfisSchema
      .parse(await pedirAoProvedor(chave, "profiles"))
      .profiles.find(daOrganizacao);
    if (!achado) throw erro;
    return achado._id;
  }
}

export interface PaginaDeConexao {
  profileId: string;
  /** Para onde o provedor devolve o navegador, com `connected`/`error` acrescentados. */
  redirectUrl: string;
  /** O número já está na app WhatsApp Business e continua nela (coexistência). */
  coexistencia: boolean;
  marca: string;
  /** `#RRGGBB`; outro formato fica de fora, porque o provedor recusa a chamada inteira. */
  cor: string | null;
  idioma: string;
}

/** O provedor só conhece estes três idiomas na página hospedada. */
function idiomaDaPagina(idioma: string): "es" | "pt-BR" | "en" {
  const base = idioma.toLowerCase();
  if (base.startsWith("es")) return "es";
  if (base.startsWith("pt")) return "pt-BR";
  return "en";
}

/**
 * O navegador da pessoa vai para este endereço: só https. A exceção é a própria
 * máquina (`localhost`/`127.0.0.1`), que é onde o dublê do provedor responde nas …
 */
function enderecoSeguro(url: string): boolean {
  const u = new URL(url);
  return (
    u.protocol === "https:" ||
    (u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname))
  );
}

/**
 * A URL da página de cadastro hospedada pelo provedor (`signup=hosted`): ela
 * abre a janela da Meta e conecta o número escolhido.
 */
export async function urlDaPaginaDeConexao(chave: string, p: PaginaDeConexao): Promise<string> {
  const query = new URLSearchParams({
    profileId: p.profileId,
    redirect_url: p.redirectUrl,
    onboarding: p.coexistencia ? "business_app" : "api",
    signup: "hosted",
    brandName: p.marca.trim().slice(0, 60) || "CRM",
    language: idiomaDaPagina(p.idioma),
  });
  if (p.cor && /^#[0-9a-fA-F]{6}$/.test(p.cor)) query.set("primaryColor", p.cor);
  const { authUrl } = z
    .object({ authUrl: z.string().url() })
    .parse(await pedirAoProvedor(chave, `connect/whatsapp?${query.toString()}`));
  if (!enderecoSeguro(authUrl))
    throw new ErroDoProvedor("The provider returned an insecure address.");
  return authUrl;
}

const contasSchema = z.object({
  accounts: z.array(
    z.object({
      _id: z.string(),
      platform: z.string(),
      username: z.string().nullish(),
      displayName: z.string().nullish(),
      isActive: z.boolean(),
      profileId: z.union([z.string(), z.object({ _id: z.string() })]),
    }),
  ),
});

export interface ContaConectada {
  accountId: string;
  /** E.164 com `+`, quando o provedor o informa. */
  telefone: string | null;
  nome: string | null;
}

type ContaDoProvedor = z.infer<typeof contasSchema>["accounts"][number];

/** As contas DESTE perfil, ativas ou não — o filtro do provedor é conferido de novo aqui. */
async function contasDoPerfil(chave: string, profileId: string): Promise<ContaDoProvedor[]> {
  const { accounts } = contasSchema.parse(
    await pedirAoProvedor(chave, `accounts?profileId=${encodeURIComponent(profileId)}`),
  );
  return accounts.filter(
    (a) => (typeof a.profileId === "string" ? a.profileId : a.profileId._id) === profileId,
  );
}

/** As contas de WhatsApp ativas DESTE perfil. */
async function whatsappsDoPerfil(chave: string, profileId: string): Promise<ContaDoProvedor[]> {
  return (await contasDoPerfil(chave, profileId)).filter(
    (a) => a.platform === "whatsapp" && a.isActive,
  );
}

/**
 * A conta está NESTE perfil, ativa ou não? É o que a exclusão confere antes de
 * desconectar com a chave da instalação:
 */
export async function contaEstaNoPerfil(
  chave: string,
  profileId: string,
  accountId: string,
): Promise<boolean> {
  return (await contasDoPerfil(chave, profileId)).some((a) => a._id === accountId);
}

function paraContaConectada(conta: ContaDoProvedor): ContaConectada {
  const digitos = (conta.username ?? "").replace(/\D/g, "");
  return {
    accountId: conta._id,
    telefone: digitos ? `+${digitos}` : null,
    nome: conta.displayName ?? null,
  };
}

/**
 * A conta que voltou na URL está NESTE perfil, é de WhatsApp e está ativa?
 * `null` quando não: a volta não prova nada sozinha, quem prova é o provedor.
 */
export async function contaConectadaNoPerfil(
  chave: string,
  profileId: string,
  accountId: string,
): Promise<ContaConectada | null> {
  const conta = (await whatsappsDoPerfil(chave, profileId)).find((a) => a._id === accountId);
  return conta ? paraContaConectada(conta) : null;
}

/**
 * O número que o perfil JÁ tem, se tiver. O provedor aceita um WhatsApp por
 * perfil:
 */
export async function whatsappDoPerfil(
  chave: string,
  profileId: string,
): Promise<ContaConectada | null> {
  const [conta] = await whatsappsDoPerfil(chave, profileId);
  return conta ? paraContaConectada(conta) : null;
}

const webhooksSchema = z.object({
  webhooks: z.array(z.object({ _id: z.string(), url: z.string(), isActive: z.boolean() })),
});

/** A assinatura de webhook deste número, filtrada à conta. Devolve o id. */
export async function garantirWebhook(
  chave: string,
  w: { url: string; segredo: string; segredoNovo: boolean; accountId: string; nome: string },
): Promise<string> {
  const { webhooks } = webhooksSchema.parse(await pedirAoProvedor(chave, "webhooks/settings"));
  const achada = webhooks.find((h) => h.url === w.url);
  if (achada && w.segredoNovo) {
    await apagarWebhook(chave, achada._id);
  } else if (achada) {
    await pedirAoProvedor(
      chave,
      "webhooks/settings",
      { webhookId: achada._id, accountIds: [w.accountId], isActive: true },
      "PUT",
    );
    return achada._id;
  }
  const criada = z.object({ webhook: z.object({ _id: z.string() }) }).parse(
    await pedirAoProvedor(chave, "webhooks/settings", {
      name: w.nome.slice(0, 50),
      url: w.url,
      secret: w.segredo,
      events: [...EVENTOS_DO_WEBHOOK],
      accountIds: [w.accountId],
      isActive: true,
    }),
  );
  return criada.webhook._id;
}

/** 404 num DELETE é "já saiu": uma nova tentativa tem de convergir. */
async function apagarNoProvedor(chave: string, caminho: string): Promise<void> {
  try {
    await pedirAoProvedor(chave, caminho, undefined, "DELETE");
  } catch (erro) {
    if (!(erro instanceof ErroDoProvedor && erro.upstreamStatus === 404)) throw erro;
  }
}

export async function apagarWebhook(chave: string, webhookId: string): Promise<void> {
  await apagarNoProvedor(chave, `webhooks/settings?webhookId=${encodeURIComponent(webhookId)}`);
}

/** Desconecta o número do provedor: a conta deixa de contar na fatura da instalação. */
export async function desconectarConta(chave: string, accountId: string): Promise<void> {
  await apagarNoProvedor(chave, `accounts/${encodeURIComponent(accountId)}`);
}

/**
 * O motivo que o provedor acrescenta na volta (`?error=`), na língua de quem
 * opera. Desconhecido cai no genérico:
 */
export function motivoDaVolta(codigo: string | null): string {
  switch (codigo) {
    case "connection_cancelled":
      return "The connection was canceled in the Meta window.";
    case "one_whatsapp_per_profile":
      return "This organization already has a connected number. Remove the current connection before connecting another one.";
    case "whatsapp_number_already_connected":
    case "whatsapp_number_pinned_to_profile":
      return "This number is already connected in another account. Disconnect it there before connecting here.";
    case "payment_required":
      return "This installation's provider account needs a payment method. Tell the installation administrator.";
    case "session_expired":
      return "The connection page expired. Try again.";
    default:
      return "Meta didn't complete the connection. Try again.";
  }
}
