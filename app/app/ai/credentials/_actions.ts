"use server";
/**
 * Thin server actions for the credentials screen. AES-GCM encryption and
 * asynchronous provider validation live in the `/api/v1/ai/credentials/*` REST routes.
 */
import { revalidatePath } from "next/cache";

export async function refreshCredentialsView() {
  revalidatePath("/app/ai/credentials");
}
