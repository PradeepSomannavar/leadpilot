import { Fragment } from "react";

import { partesComLinks } from "@/lib/inbox/links-no-texto";

/** O corpo do texto com os endereços como âncora (#4576). */
export function TextoComLinks({ texto }: { texto: string }) {
  return (
    <>
      {partesComLinks(texto).map((parte, i) =>
        parte.href ? (
          <a
            key={i}
            href={parte.href}
            target="_blank"
            rel="noopener noreferrer"
            className="wrap-anywhere underline underline-offset-2"
          >
            {parte.texto}
          </a>
        ) : (
          <Fragment key={i}>{parte.texto}</Fragment>
        ),
      )}
    </>
  );
}
