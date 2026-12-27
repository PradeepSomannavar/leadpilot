/**
 * Section tabs were removed from this layout because they only appeared within
 * `/app/ai/*`, making Knowledge, Credentials, and Usage hard to find from outside it.
 */
export default function AiLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}
