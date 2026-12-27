"use client";

import * as React from "react";

import { cn } from "@/lib/utils";
import { CaretDown } from "@/lib/ui/icons";

interface ContextOfAccordion {
  aberto: string | null;
  alternar: (valueLocal: string) => void;
}

const Ctx = React.createContext<ContextOfAccordion | null>(null);

function useAccordion(): ContextOfAccordion {
  const ctx = React.useContext(Ctx);
  if (!ctx) throw new Error("<AccordionItem> must be inside <Accordion>");
  return ctx;
}

export function Accordion({
  value,
  onValueChange,
  className,
  children,
}: {
  value: string | null;
  onValueChange: (valueLocal2: string | null) => void;
  className?: string;
  children: React.ReactNode;
}) {
  const toggle = React.useCallback(
    (valueLocal3: string) => onValueChange(value === valueLocal3 ? null : valueLocal3),
    [onValueChange, value],
  );
  const context = React.useMemo(() => ({ aberto: value, alternar: toggle }), [toggle, value]);
  return (
    <Ctx.Provider value={context}>
      <ul className={cn("flex flex-col gap-2", className)}>{children}</ul>
    </Ctx.Provider>
  );
}

export function AccordionItem({
  value,
  summary,
  children,
  className,
  contentClassName,
}: {
  value: string;
  summary: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  const { aberto: open, alternar: toggleLocal } = useAccordion();
  const idOfButton = React.useId();
  const idOfPanel = React.useId();
  const expanded = open === value;

  return (
    <li className={cn("rounded-md border border-border/60 text-sm", className)}>
      <button
        type="button"
        id={idOfButton}
        aria-expanded={expanded}
        aria-controls={idOfPanel}
        onClick={() => toggleLocal(value)}
        className="flex w-full items-start gap-2 rounded-md p-3 text-left hover:bg-accent-soft focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{summary}</span>
        <CaretDown
          aria-hidden
          className={cn(
            "mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform",
            expanded && "rotate-180",
          )}
        />
      </button>
      {expanded ? (
        <div
          id={idOfPanel}
          role="region"
          aria-labelledby={idOfButton}
          className={cn("flex flex-col gap-2 border-t border-border/60 p-3", contentClassName)}
        >
          {children}
        </div>
      ) : null}
    </li>
  );
}
