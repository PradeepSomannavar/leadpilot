
import { createAdminClient } from "@/lib/supabase/admin";

export type EstadoDoPedido = "pending" | "approved" | "rejected";

export type PedidoPendente = {
  id: string;
  email: string | null;
  organizationName: string;
  createdAt: string;
};


export async function createRegistrationRequest(
  userId: string,
  organizationName: string,
): Promise<{ created: boolean; id: string | null }> {
  const { data, error } = await createAdminClient()
    .from("registration_requests")
    .insert({ user_id: userId, requested_organization_name: organizationName })
    .select("id")
    .single();

  if (error?.code === "23505") return { created: false, id: null };
  if (error) throw new Error(`registration_request_insert_failed: ${error.message}`);
  return { created: true, id: (data as { id: string }).id };
}


export async function estadoDoPedido(userId: string): Promise<EstadoDoPedido | null> {
  const { data, error } = await createAdminClient()
    .from("registration_requests")
    .select("status")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return (data as { status: EstadoDoPedido }).status;
}


export async function listPendingRegistrationRequests(): Promise<PedidoPendente[]> {
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("registration_requests")
    .select("id, user_id, requested_organization_name, created_at")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(100);
  if (error || !data) return [];

  const rows = data as Array<{
    id: string;
    user_id: string;
    requested_organization_name: string;
    created_at: string;
  }>;


  return Promise.all(
    rows.map(async (row) => {
      const { data: auth } = await admin.auth.admin.getUserById(row.user_id);
      return {
        id: row.id,
        email: auth.user?.email ?? null,
        organizationName: row.requested_organization_name,
        createdAt: row.created_at,
      };
    }),
  );
}
