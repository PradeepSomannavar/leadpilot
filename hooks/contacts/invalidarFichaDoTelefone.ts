"use client";
import type { QueryClient } from "@tanstack/react-query";

export function invalidarFichaDoTelefone(qc: QueryClient, contactId: string): void {
  qc.invalidateQueries({ queryKey: ["contact", contactId] });
  qc.invalidateQueries({ queryKey: ["contacts"] });
  qc.invalidateQueries({ queryKey: ["conversations"] });
  qc.invalidateQueries({ queryKey: ["conversation-reply-address"] });
}
