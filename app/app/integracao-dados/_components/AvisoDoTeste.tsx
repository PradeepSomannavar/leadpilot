"use client";

import { useT } from "@/hooks/i18n/useT";
import {
  WRITE_NOTICE,
  BROAD_READ_NOTICE,
  ROLE_NOTICE,
  UNCHECKED_NOTICE,
} from "@/lib/external-db/dialetos/mysql/grants";

/**
 * O aviso do último teste, em amarelo e SEPARADO do erro: o teste passou, mas há
 * algo que a pessoa deveria saber (por exemplo, que o usuário do banco pode …
 */
export function AvisoDoTeste({ aviso }: { aviso: string | null }) {
  const t = useT();
  if (!aviso) return null;
  const tem = (frase: string): boolean => aviso.includes(frase);
  const conhecido = tem(WRITE_NOTICE) || tem(BROAD_READ_NOTICE) || tem(ROLE_NOTICE) || tem(UNCHECKED_NOTICE);
  return (
    <div role="status" className="space-y-0.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
      {tem(WRITE_NOTICE) && <p>{t(WRITE_NOTICE)}</p>}
      {tem(BROAD_READ_NOTICE) && <p>{t(BROAD_READ_NOTICE)}</p>}
      {tem(ROLE_NOTICE) && <p>{t(ROLE_NOTICE)}</p>}
      {tem(UNCHECKED_NOTICE) && <p>{t(UNCHECKED_NOTICE)}</p>}
      {!conhecido && <p>{aviso}</p>}
    </div>
  );
}
