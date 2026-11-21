import { createClient } from "@/lib/supabase/server";

/** Esta pessoa TEVE acesso a alguma organização e ele foi retirado? */
export async function acessoFoiRevogado(userId: string): Promise<boolean> {
  try {
    const supabase = await createClient();
    // A RLS `user_orgs_select` já limita a `user_id = auth.uid()`;
    const { data, error } = await supabase
      .from("user_organizations")
      .select("id")
      .eq("user_id", userId)
      .not("revoked_at", "is", null)
      .limit(1);

    if (error) return false;
    return (data?.length ?? 0) > 0;
  } catch {
    return false;
  }
}
