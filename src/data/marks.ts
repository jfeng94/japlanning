import type { HoursState } from "../hours/evaluate-all.ts";

/**
 * The one marker a row or pin shows next to a place, highest precedence
 * first: hours unknown, closed at the chosen moment, checked in (been
 * there, 2026-12-02), bookmarked, key branch. Rows and pins read the same answer so the list and the map
 * never disagree. "Unknown" only counts while the user is asking about
 * opening times (the open-now filter, or an "open at" time): it answers
 * "is this open?" with "we don't know". "Closed" always shows, so a shut
 * shop can be skipped without opening its card.
 */
export type Mark = "unknown" | "closed" | "checkin" | "bookmark" | "star";

export interface MarkInputs {
  /** The evaluated open state, only for a layer with hours and once the parser has run; otherwise undefined. */
  hours?: HoursState;
  bookmarked: boolean;
  /** Checked in there at least once (docs/proposals/check-ins.md). */
  checkedIn?: boolean;
  starred: boolean;
  /** The open-now filter is on, or an "open at" time is set. */
  seekingOpen: boolean;
}

export function markFor({ hours, bookmarked, checkedIn, starred, seekingOpen }: MarkInputs): Mark | undefined {
  if (hours === "unknown" && seekingOpen) return "unknown";
  if (hours === "closed") return "closed";
  if (checkedIn) return "checkin";
  if (bookmarked) return "bookmark";
  if (starred) return "star";
  return undefined;
}

/** Accessible names for the marks. */
export const MARK_LABELS: Record<Mark, string> = {
  unknown: "Hours unknown",
  closed: "Closed",
  checkin: "Checked in",
  bookmark: "Bookmarked",
  star: "Key branch",
};
