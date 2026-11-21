/** O link para um NEGÓCIO a partir de Configurações › Conversões. */

/**
 * A URL estável de um negócio — a mesma que o board e o dossiê já entendem.
 * Exportada para quem precisa só do caminho (teste, link em texto).
 */
export function caminhoDoNegocio(leadId: string): string {
  return `/app/leads/${leadId}`;
}

export function LinkDoNegocio({
  leadId,
  className,
  children,
}: {
  leadId: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <a className={className} href={caminhoDoNegocio(leadId)}>
      {children}
    </a>
  );
}
