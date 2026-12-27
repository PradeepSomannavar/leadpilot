
export function dealPath(leadId: string): string {
  return `/app/leads/${leadId}`;
}

export function DealLink({
  leadId,
  className,
  children,
}: {
  leadId: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <a className={className} href={dealPath(leadId)}>
      {children}
    </a>
  );
}
