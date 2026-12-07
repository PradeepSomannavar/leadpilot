"use client";

import { SegmentError } from "@/components/feedback/SegmentError";

export default function CalendarError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <SegmentError {...props} segment="agenda" />;
}
