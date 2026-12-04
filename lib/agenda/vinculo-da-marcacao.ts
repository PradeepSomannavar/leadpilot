"use client";

import * as React from "react";

export type BookingLink = {
  contact: string;
  conversation: string;
};

export const NO_LINK: BookingLink = { contact: "", conversation: "" };

export function useBookingLink() {
  const fromRoute = React.useRef<BookingLink>(NO_LINK);
  const [link, setLink] = React.useState<BookingLink>(NO_LINK);

  const registerRoute = React.useCallback((newValue: BookingLink) => {
    fromRoute.current = newValue;
    if (!newValue.contact) return false;
    setLink(newValue);
    return true;
  }, []);

  const restart = React.useCallback(() => setLink(fromRoute.current), []);

  const choose = React.useCallback((newValue: BookingLink) => setLink(newValue), []);

  return { vinculo: link, registrarRota: registerRoute, reiniciar: restart, escolher: choose };
}
