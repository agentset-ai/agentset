import { useState } from "react";

export interface CursorPaginationState {
  /** the cursor of the page shown; null on the first page */
  cursor: string | null;
  /** the cursors of the pages after the first one, up to the shown one */
  cursors: string[];
}

const FIRST_PAGE: CursorPaginationState = { cursor: null, cursors: [] };

/** How the page stack moves: one page on, one page back, or to the start. */
export const cursorPagination = {
  next: (
    state: CursorPaginationState,
    nextCursor: string | null | undefined,
  ): CursorPaginationState =>
    nextCursor
      ? { cursor: nextCursor, cursors: [...state.cursors, nextCursor] }
      : state,
  previous: (state: CursorPaginationState): CursorPaginationState => {
    // drop the shown page; the one before it (or the first) is shown
    const cursors = state.cursors.slice(0, -1);
    return { cursor: cursors.at(-1) ?? null, cursors };
  },
  reset: (): CursorPaginationState => FIRST_PAGE,
};

export function useCursorPagination() {
  const [state, setState] = useState<CursorPaginationState>(FIRST_PAGE);
  const [cursorDirection] = useState<"forward" | "backward">("forward");

  const handleNext = ({ nextCursor }: { nextCursor?: string | null }) => {
    setState((prev) => cursorPagination.next(prev, nextCursor));
  };

  const handlePrevious = () => {
    setState(cursorPagination.previous);
  };

  const reset = () => {
    setState(cursorPagination.reset());
  };

  return {
    cursor: state.cursor ?? undefined,
    cursorDirection,
    handleNext,
    handlePrevious,
    hasPrevious: state.cursors.length > 0,
    reset,
  };
}
