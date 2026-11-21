"use server";
/**
 * Server actions thin para a tela de credentials. A lógica pesada (AES-GCM
 * encrypt + async provider validation) vive nas rotas REST `/api/v1/ai/credentials/*` …
 */
import { revalidatePath } from "next/cache";

export async function refreshCredentialsView() {
  revalidatePath("/app/ai/credentials");
}
