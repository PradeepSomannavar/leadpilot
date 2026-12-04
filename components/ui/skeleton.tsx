import { cn } from "@/lib/utils";

function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div data-esqueleto className={cn("ds-esqueleto rounded-md", className)} {...props} />;
}

export { Skeleton };
