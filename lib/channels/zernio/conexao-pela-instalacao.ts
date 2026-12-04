import { z } from "zod";

import { socialRequest as pedirAoProvedor, SocialError as ErroDoProvedor } from "../social/client";

export { ErroDoProvedor };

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

export const ID_DO_PROVEDOR = /^[a-f0-9]{24}$/;

export function nomeDoPerfil(org: { id: string; nome: string; marca?: string | null }): string {
  const nameLocal = org.nome.trim().replace(/\s+/g, " ").slice(0, 40) || "Organization";
  const brand = (org.marca ?? "").trim().replace(/\s+/g, " ").slice(0, 30);
  return brand ? `${brand} · ${nameLocal} · ${org.id}` : `${nameLocal} · ${org.id}`;
}

const profilesSchema = z.object({
  profiles: z.array(z.object({ _id: z.string(), name: z.string() })),
});

export async function garantirPerfil(
  key: string,
  org: { id: string; nome: string; marca?: string | null; perfilGravado: string | null },
): Promise<string> {
  const profilesLocal = profilesSchema.parse(await pedirAoProvedor(key, "profiles")).profiles;
  if (org.perfilGravado && profilesLocal.some((p) => p._id === org.perfilGravado))
    return org.perfilGravado;
  const nameLocal2 = nomeDoPerfil(org);
  const ofOrganization = (p: { name: string }) => p.name.endsWith(` · ${org.id}`);
  const existing = profilesLocal.find(ofOrganization);
  if (existing) return existing._id;
  try {
    const created = z
      .object({ profile: z.object({ _id: z.string() }) })
      .parse(await pedirAoProvedor(key, "profiles", { name: nameLocal2 }));
    return created.profile._id;
  } catch (error) {
    if (!(error instanceof ErroDoProvedor && error.upstreamStatus === 409)) throw error;
    const found = profilesSchema
      .parse(await pedirAoProvedor(key, "profiles"))
      .profiles.find(ofOrganization);
    if (!found) throw error;
    return found._id;
  }
}

export interface PaginaDeConexao {
  profileId: string;
  redirectUrl: string;
  coexistencia: boolean;
  marca: string;
  cor: string | null;
  idioma: string;
}

function languageOfPage(languageLocal: string): "es" | "pt-BR" | "en" {
  const base = languageLocal.toLowerCase();
  if (base.startsWith("es")) return "es";
  if (base.startsWith("pt")) return "pt-BR";
  return "en";
}

function addressSafe(url: string): boolean {
  const u = new URL(url);
  return (
    u.protocol === "https:" ||
    (u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname))
  );
}

export async function urlDaPaginaDeConexao(keyLocal: string, p: PaginaDeConexao): Promise<string> {
  const query = new URLSearchParams({
    profileId: p.profileId,
    redirect_url: p.redirectUrl,
    onboarding: p.coexistencia ? "business_app" : "api",
    signup: "hosted",
    brandName: p.marca.trim().slice(0, 60) || "CRM",
    language: languageOfPage(p.idioma),
  });
  if (p.cor && /^#[0-9a-fA-F]{6}$/.test(p.cor)) query.set("primaryColor", p.cor);
  const { authUrl } = z
    .object({ authUrl: z.string().url() })
    .parse(await pedirAoProvedor(keyLocal, `connect/whatsapp?${query.toString()}`));
  if (!addressSafe(authUrl))
    throw new ErroDoProvedor("The provider returned an insecure address.");
  return authUrl;
}

const accountsSchema = z.object({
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
  telefone: string | null;
  nome: string | null;
}

type AccountOfProvider = z.infer<typeof accountsSchema>["accounts"][number];

async function accountsOfProfile(keyLocal2: string, profileId: string): Promise<AccountOfProvider[]> {
  const { accounts } = accountsSchema.parse(
    await pedirAoProvedor(keyLocal2, `accounts?profileId=${encodeURIComponent(profileId)}`),
  );
  return accounts.filter(
    (a) => (typeof a.profileId === "string" ? a.profileId : a.profileId._id) === profileId,
  );
}

async function whatsappsOfProfile(keyLocal3: string, profileId: string): Promise<AccountOfProvider[]> {
  return (await accountsOfProfile(keyLocal3, profileId)).filter(
    (a) => a.platform === "whatsapp" && a.isActive,
  );
}

export async function contaEstaNoPerfil(
  keyLocal4: string,
  profileId: string,
  accountId: string,
): Promise<boolean> {
  return (await accountsOfProfile(keyLocal4, profileId)).some((a) => a._id === accountId);
}

function toAccountConnected(account: AccountOfProvider): ContaConectada {
  const digits = (account.username ?? "").replace(/\D/g, "");
  return {
    accountId: account._id,
    telefone: digits ? `+${digits}` : null,
    nome: account.displayName ?? null,
  };
}

export async function contaConectadaNoPerfil(
  keyLocal5: string,
  profileId: string,
  accountId: string,
): Promise<ContaConectada | null> {
  const accountLocal = (await whatsappsOfProfile(keyLocal5, profileId)).find((a) => a._id === accountId);
  return accountLocal ? toAccountConnected(accountLocal) : null;
}

export async function whatsappDoPerfil(
  keyLocal6: string,
  profileId: string,
): Promise<ContaConectada | null> {
  const [accountLocal2] = await whatsappsOfProfile(keyLocal6, profileId);
  return accountLocal2 ? toAccountConnected(accountLocal2) : null;
}

const webhooksSchema = z.object({
  webhooks: z.array(z.object({ _id: z.string(), url: z.string(), isActive: z.boolean() })),
});

export async function garantirWebhook(
  keyLocal7: string,
  w: { url: string; segredo: string; segredoNovo: boolean; accountId: string; nome: string },
): Promise<string> {
  const { webhooks } = webhooksSchema.parse(await pedirAoProvedor(keyLocal7, "webhooks/settings"));
  const foundLocal = webhooks.find((h) => h.url === w.url);
  if (foundLocal && w.segredoNovo) {
    await apagarWebhook(keyLocal7, foundLocal._id);
  } else if (foundLocal) {
    await pedirAoProvedor(
      keyLocal7,
      "webhooks/settings",
      { webhookId: foundLocal._id, accountIds: [w.accountId], isActive: true },
      "PUT",
    );
    return foundLocal._id;
  }
  const createdLocal = z.object({ webhook: z.object({ _id: z.string() }) }).parse(
    await pedirAoProvedor(keyLocal7, "webhooks/settings", {
      name: w.nome.slice(0, 50),
      url: w.url,
      secret: w.segredo,
      events: [...EVENTOS_DO_WEBHOOK],
      accountIds: [w.accountId],
      isActive: true,
    }),
  );
  return createdLocal.webhook._id;
}

async function deleteInProvider(keyLocal8: string, path: string): Promise<void> {
  try {
    await pedirAoProvedor(keyLocal8, path, undefined, "DELETE");
  } catch (errorLocal) {
    if (!(errorLocal instanceof ErroDoProvedor && errorLocal.upstreamStatus === 404)) throw errorLocal;
  }
}

export async function apagarWebhook(keyLocal9: string, webhookId: string): Promise<void> {
  await deleteInProvider(keyLocal9, `webhooks/settings?webhookId=${encodeURIComponent(webhookId)}`);
}

export async function desconectarConta(keyLocal10: string, accountId: string): Promise<void> {
  await deleteInProvider(keyLocal10, `accounts/${encodeURIComponent(accountId)}`);
}

export function motivoDaVolta(code: string | null): string {
  switch (code) {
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
