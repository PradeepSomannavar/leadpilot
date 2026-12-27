"use client";
import { useRef } from "react";
import { useT } from "@/hooks/i18n/useT";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { CalendarDots, FileText, ImageSquare, Plus, UserCircle } from "@/lib/ui/icons";

interface Props {
  disabled?: boolean;
  onPick: (files: File[]) => void;
  onPickContact?: () => void;
  onAgendar?: () => void;
}

export function AttachMenu({ disabled, onPick, onPickContact, onAgendar: onSchedule }: Props) {
  const t = useT();
  const mediaRef = useRef<HTMLInputElement | null>(null);
  const docRef = useRef<HTMLInputElement | null>(null);

  const handle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length) onPick(files);
    e.target.value = "";
  };

  return (
    <>
      <TooltipProvider delayDuration={200}>
        <Popover>
          <Tooltip>
            <TooltipTrigger asChild>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="shrink-0"
                  aria-label={t("Attach")}
                  disabled={disabled}
                >
                  <Plus size={18} weight="regular" aria-hidden />
                </Button>
              </PopoverTrigger>
            </TooltipTrigger>
            <TooltipContent>{t("Attach")}</TooltipContent>
          </Tooltip>
          <PopoverContent align="start" side="top" className="w-52 p-1">
            <button
              type="button"
              className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-muted lg:min-h-0"
              onClick={() => mediaRef.current?.click()}
            >
              <ImageSquare size={18} weight="duotone" className="text-primary" aria-hidden />
              {t("Photos and videos")}
            </button>
            <button
              type="button"
              className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-muted lg:min-h-0"
              onClick={() => docRef.current?.click()}
            >
              <FileText size={18} weight="duotone" className="text-primary" aria-hidden />
              {t("Document")}
            </button>
            {onPickContact && (
              <button
                type="button"
                className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-muted lg:min-h-0"
                onClick={onPickContact}
              >
                <UserCircle size={18} weight="duotone" className="text-primary" aria-hidden />
                {t("Contact")}
              </button>
            )}
            {onSchedule && (
              <button
                type="button"
                className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-muted lg:min-h-0"
                onClick={onSchedule}
              >
                <CalendarDots size={18} weight="duotone" className="text-primary" aria-hidden />
                {t("Scheduled messages")}
              </button>
            )}
          </PopoverContent>
        </Popover>
      </TooltipProvider>
      <input
        ref={mediaRef}
        type="file"
        multiple
        accept="image/*,video/*"
        className="hidden"
        onChange={handle}
      />
      <input
        ref={docRef}
        type="file"
        multiple
        accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.xml"
        className="hidden"
        onChange={handle}
      />
    </>
  );
}
