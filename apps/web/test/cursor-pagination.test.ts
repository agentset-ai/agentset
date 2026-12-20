import type { CursorPaginationState } from "@/hooks/use-cursor-pagination";
import { cursorPagination } from "@/hooks/use-cursor-pagination";
import { describe, expect, it } from "vitest";

type Step = ["next", string | null] | ["previous"] | ["reset"];

const walk = (steps: Step[]) =>
  steps.reduce<CursorPaginationState>(
    (state, [move, nextCursor]) =>
      move === "next"
        ? cursorPagination.next(state, nextCursor)
        : cursorPagination[move](state),
    cursorPagination.reset(),
  );

describe("cursor pagination", () => {
  it("starts on the first page", () => {
    expect(walk([])).toEqual({ cursor: null, cursors: [] });
  });

  it("goes back one page at a time", () => {
    const steps: Step[] = [
      ["next", "n1"],
      ["next", "n2"],
    ];
    expect(walk(steps)).toEqual({ cursor: "n2", cursors: ["n1", "n2"] });

    steps.push(["previous"]);
    expect(walk(steps)).toEqual({ cursor: "n1", cursors: ["n1"] });

    steps.push(["previous"]);
    expect(walk(steps)).toEqual({ cursor: null, cursors: [] });
  });

  it("pages correctly after going back and forth", () => {
    expect(
      walk([
        ["next", "n1"],
        ["next", "n2"],
        ["previous"],
        ["next", "n2"],
        ["previous"],
      ]),
    ).toEqual({ cursor: "n1", cursors: ["n1"] });

    expect(
      walk([
        ["next", "n1"],
        ["previous"],
        ["next", "n1"],
        ["next", "n2"],
        ["next", "n3"],
        ["previous"],
        ["previous"],
      ]),
    ).toEqual({ cursor: "n1", cursors: ["n1"] });
  });

  it("stays on the last page without a next cursor", () => {
    expect(
      walk([
        ["next", "n1"],
        ["next", null],
      ]),
    ).toEqual({
      cursor: "n1",
      cursors: ["n1"],
    });
  });

  it("goes back to the first page on reset", () => {
    expect(walk([["next", "n1"], ["next", "n2"], ["reset"]])).toEqual({
      cursor: null,
      cursors: [],
    });
  });

  it("stays on the first page when going back from it", () => {
    expect(walk([["previous"]])).toEqual({ cursor: null, cursors: [] });
  });
});
