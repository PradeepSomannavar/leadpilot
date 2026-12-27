import { NextResponse, type NextRequest } from "next/server";

import { outputBranding } from "@/lib/branding/exit";
import { installationLanguage } from "@/lib/email/email-language";
import {
  ACCESS_TEMPLATES,
  buildAccessTemplate,
  type AccessTemplate,
} from "@/lib/email/templates/access-gotrue";

/** GET /email-templates/{confirmation,recovery} — o molde que o GoTrue busca. */

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ modelo: string }> },
): Promise<NextResponse> {
  const { modelo } = await params;

  if (!ACCESS_TEMPLATES.includes(modelo as AccessTemplate)) {
    return new NextResponse("unknown template", { status: 404 });
  }

  const marca = await outputBranding(null);

  const idioma = installationLanguage();

  return new NextResponse(buildAccessTemplate(modelo as AccessTemplate, marca, idioma), {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=300",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
