import { createClient } from "@/lib/supabase/server";


export async function wasAccessRevoked(userId: string): Promise<boolean> {
  try {
    const supabase = await createClient();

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
