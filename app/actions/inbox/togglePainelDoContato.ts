"use server";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { cookieSecure } from "@/lib/supabase/cookie-secure";

/**
 * A preferência do painel do contato recolhido — o MESMO caminho do recolher do
 * menu da esquerda (`app/actions/shell/toggleSidebar.ts`):
 */
export async function togglePainelDoContato(currentlyCollapsed: boolean): Promise<void> {
  const store = await cookies();
  store.set("inbox_painel_recolhido", currentlyCollapsed ? "0" : "1", {
    httpOnly: true,
    sameSite: "strict",
    secure: cookieSecure(),
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  revalidatePath("/app/inbox");
}
