import type { Metadata } from "next";

import { CalendarShowcase } from "./_client";

export const metadata: Metadata = {
  title: "Calendar visual kit",
  robots: { index: false, follow: false },
};

export default function CalendarShowcasePage() {
  return <CalendarShowcase />;
}
