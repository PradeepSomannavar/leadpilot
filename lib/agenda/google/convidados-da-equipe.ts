import type { SupabaseClient } from "@supabase/supabase-js";

import { normalizarConvidadosDaEquipe } from "@/lib/agenda/convidados-da-equipe";

export interface ConvidadoDaEquipe {
  user_id: string;
  email: string;
  nome: string | null;
}

const VALID_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function userName(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const raw = (metadata as Record<string, unknown>).full_name;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

export async function emailsDosConvidadosDaEquipe(
  db: SupabaseClient,
  org: string,
  ids: readonly string[] | null | undefined,
): Promise<ConvidadoDaEquipe[]> {
  const requests = normalizarConvidadosDaEquipe(ids);
  if (!requests.length || typeof db.from !== "function") return [];
  try {
    const { data: members, error: membersError } = await db
      .from("user_organizations")
      .select("user_id")
      .eq("organization_id", org)
      .in("user_id", requests)
      .is("revoked_at", null);
    if (membersError) return [];
    const fromOrganization = new Set(
      ((members ?? []) as Array<{ user_id: string }>).map((m) => String(m.user_id).toLowerCase()),
    );

    const { data: connections } = await db
      .from("calendar_connections")
      .select("user_id,account_email,status,updated_at")
      .eq("organization_id", org)
      .in("user_id", requests)
      .eq("status", "healthy")
      .order("updated_at", { ascending: false });
    const byAccount = new Map<string, string>();
    for (const c of (connections ?? []) as Array<{ user_id: string; account_email: string | null }>) {
      const key = String(c.user_id).toLowerCase();
      const email = typeof c.account_email === "string" ? c.account_email.trim() : "";
      if (!byAccount.has(key) && VALID_EMAIL.test(email)) byAccount.set(key, email);
    }

    const output: ConvidadoDaEquipe[] = [];
    for (const id of requests) {
      if (!fromOrganization.has(id)) continue;
      const account = byAccount.get(id);
      if (account) {
        output.push({ user_id: id, email: account, nome: null });
        continue;
      }
      const login = await loginEmail(db, id);
      if (login) output.push({ user_id: id, email: login.email, nome: login.nome });
    }
    return output;
  } catch {
    return [];
  }
}

export async function emailsDeQuemSaiuDoEvento(
  db: SupabaseClient,
  org: string,
  published: readonly string[],
  listed: readonly string[],
): Promise<string[]> {
  const ids = normalizarConvidadosDaEquipe(published);
  if (!ids.length || typeof db.from !== "function") return [];
  const { data: links, error } = await db
    .from("user_organizations")
    .select("user_id,revoked_at")
    .eq("organization_id", org)
    .in("user_id", ids);
  if (error) throw new Error("Failed to check who left the event.");
  const remain = new Set(normalizarConvidadosDaEquipe(listed));
  const left = ((links ?? []) as Array<{ user_id: string; revoked_at: string | null }>)
    .filter((v) => v.revoked_at !== null || !remain.has(String(v.user_id).toLowerCase()))
    .map((v) => String(v.user_id).toLowerCase());
  if (!left.length) return [];
  const { data: accounts, error: accountsError } = await db
    .from("calendar_connections")
    .select("account_email")
    .eq("organization_id", org)
    .in("user_id", left);
  if (accountsError) throw new Error("Failed to check who left the event.");
  const emails = ((accounts ?? []) as Array<{ account_email: string | null }>).map((c) => c.account_email);
  const admin = resolveAdmin(db);
  for (const id of admin ? left : []) {
    const { data, error: userError } = await admin!.getUserById(id);
    if (userError) throw new Error("Failed to check who left the event.");
    emails.push(data.user?.email ?? null);
  }
  return emails.filter((e): e is string => Boolean(e?.trim()));
}

async function loginEmail(
  db: SupabaseClient,
  userId: string,
): Promise<{ email: string; nome: string | null } | null> {
  try {
    const admin = resolveAdmin(db);
    if (!admin) return null;
    const { data, error } = await admin.getUserById(userId);
    if (error || !data?.user || data.user.id !== userId) return null;
    const email = typeof data.user.email === "string" ? data.user.email.trim() : "";
    if (!VALID_EMAIL.test(email)) return null;
    return { email, nome: userName(data.user.user_metadata) };
  } catch {
    return null;
  }
}

function resolveAdmin(
  db: SupabaseClient,
): { getUserById: SupabaseClient["auth"]["admin"]["getUserById"] } | null {
  const auth = (db as { auth?: { admin?: { getUserById?: unknown } } }).auth;
  const admin = auth?.admin;
  if (!admin || typeof admin.getUserById !== "function") return null;
  return admin as { getUserById: SupabaseClient["auth"]["admin"]["getUserById"] };
}
