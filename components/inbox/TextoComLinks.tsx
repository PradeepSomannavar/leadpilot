import { Fragment } from "react";

import { partesComLinks } from "@/lib/inbox/links-no-texto";

export function TextoComLinks({ texto: text }: { texto: string }) {
  return (
    <>
      {partesComLinks(text).map((part, i) =>
        part.href ? (
          <a
            key={i}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer"
            className="wrap-anywhere underline underline-offset-2"
          >
            {part.texto}
          </a>
        ) : (
          <Fragment key={i}>{part.texto}</Fragment>
        ),
      )}
    </>
  );
}
