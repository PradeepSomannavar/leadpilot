"use client";
import { useState } from "react";
import { useHotkeys } from "react-hotkeys-hook";
import { Search } from "lucide-react";
import { useT } from "@/hooks/i18n/useT";
import { CommandPalette } from "@/components/shell/CommandPalette";

export function SearchTrigger() {
  const t = useT();
  const [open, setOpen] = useState(false);

  useHotkeys("mod+k", () => setOpen(true), { preventDefault: true, enableOnFormTags: true });

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group flex h-9 w-full max-w-md items-center justify-between gap-3 rounded-full border border-border bg-surface-elevated/70 px-3.5 text-[13px] text-text-subtle transition-all hover:border-border-strong hover:bg-surface-elevated hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <Search
            size={15}
            strokeWidth={1.75}
            className="shrink-0 text-text-subtle transition-colors group-hover:text-text"
            aria-hidden
          />
          <span className="truncate max-md:sr-only">{t("Search everything...")}</span>
        </span>
        <span className="hidden shrink-0 items-center gap-1 md:inline-flex">
          <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-border bg-surface px-1.5 font-mono text-[10px] font-medium text-text-muted shadow-2xs">
            ⌘
          </kbd>
          <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-border bg-surface px-1.5 font-mono text-[10px] font-medium text-text-muted shadow-2xs">
            K
          </kbd>
        </span>
      </button>
      <CommandPalette open={open} onOpenChange={setOpen} />
    </>
  );
}
