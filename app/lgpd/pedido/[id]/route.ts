import { redirect } from "next/navigation";
import { z } from "zod";

/** A porta do link do e-mail de prazo da LGPD (`lib/lgpd/sla-alarm.ts`). */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<never> {
  const { id } = await params;
  // Só uuid entra no destino: sem open-redirect nem caminho injetado.
  redirect(z.uuid().safeParse(id).success ? `/account-suspended?pedido=${id}` : "/app");
}
