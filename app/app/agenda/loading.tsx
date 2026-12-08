import { CalendarLoadingView } from "@/components/calendar/estados";

/**
 * The loading skeleton matches the calendar grid, with seven columns and
 * a time gutter rather than three generic bars.
 */
export default function CalendarLoading() {
  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <div className="h-14" />
      <CalendarLoadingView />
    </div>
  );
}
