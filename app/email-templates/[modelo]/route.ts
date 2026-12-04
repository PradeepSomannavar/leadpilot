import { NextResponse, type NextRequest } from "next/server";

import { outputBranding } from "@/lib/branding/saida";
import { idiomaDaInstalacao } from "@/lib/email/idioma-do-email";
import {
  MODELOS_DE_ACESSO,
  montarTemplateDeAcesso,
  type ModeloDeAcesso,
} from "@/lib/email/templates/acesso-gotrue";

/** GET /email-templates/{confirmation,recovery} — o molde que o GoTrue busca. */

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ modelo: string }> },
): Promise<NextResponse> {
  const { modelo } = await params;

  if (!MODELOS_DE_ACESSO.includes(modelo as ModeloDeAcesso)) {
    return new NextResponse("unknown template", { status: 404 });
  }

  // `null` = camada da INSTALAÇÃO. Confirmar conta e redefinir senha acontecem
  // quando ainda não há organização a que atribuir a pessoa — e mesmo quando há …
  const marca = await outputBranding(null);

  // O idioma do molde é o da INSTALAÇÃO (`APP_LOCALE`): o GoTrue busca este
  // endereço sozinho, sem sessão e sem saber de qual organização é a pessoa …
  const idioma = idiomaDaInstalacao();

  return new NextResponse(montarTemplateDeAcesso(modelo as ModeloDeAcesso, marca, idioma), {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      // Curto de propósito: o GoTrue já tem cache próprio de 10 min, e este
      // teto evita que uma troca de marca demore mais que isso para aparecer.
      "cache-control": "public, max-age=300",
      // O molde não é página do produto e não deve ser indexado nem seguido.
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
