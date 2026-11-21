import { cn } from "@/lib/utils";

/** O esqueleto de carregamento. */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  // `data-esqueleto` é a âncora de teste, e ela existe por um susto real.
  return <div data-esqueleto className={cn("ds-esqueleto rounded-md", className)} {...props} />;
}

export { Skeleton };
