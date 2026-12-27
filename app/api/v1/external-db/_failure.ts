/** The translation of an external database access failure into an HTTP response. */
import type { NextResponse } from "next/server";

import { fail, type ApiError } from "@/lib/api/wrappers";
import type { AccessReason } from "@/lib/external-db/access";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The external database is an OPTIONAL MODULE of the installation, off by default (doc 37,
 * `lib/installation/modules.ts`). When off, none of its routes exist:
 */
export async function ifModuleDisabled(requestId: string): Promise<NextResponse<ApiError> | null> {
  if (await isModuleEnabled(createAdminClient(), "banco_externo")) return null;
  return fail("not_found", "Not found.", 404, { requestId });
}

export function accessResponse(
  motivo: AccessReason,
  { requestId, idioma }: { requestId: string; idioma?: Idioma },
): NextResponse<ApiError> {
  const t = (text: string) => (idioma ? translate(text, idioma) : text);

  switch (motivo) {
    case "modulo_desligado":
      return fail("not_found", "Not found.", 404, { requestId });
    case "nao_encontrada":
      return fail("not_found", t("Connection not found."), 404, { requestId });
    case "desativada":
      return fail(
        "external_db_disabled",
        t("This connection is turned off. Turn it on to query the data."),
        409,
        { requestId },
      );
    case "host_bloqueado":
      return fail(
        "external_db_destination_blocked",
        t("This connection's address isn't a destination allowed by the network policy."),
        422,
        { requestId },
      );
    case "dns_falhou":
      return fail(
        "validation_failed",
        t("Couldn't resolve this connection's address. Check the host."),
        422,
        { requestId },
      );
    case "cifra_indisponivel":
      return fail(
        "external_db_key_missing",
        t(
          "The installation's encryption key isn't available, so the stored password can't be read. This is a server setting.",
        ),
        500,
        { requestId },
      );
    case "banco":
      return fail("internal_error", t("Error loading the connection."), 500, { requestId });
  }
}
