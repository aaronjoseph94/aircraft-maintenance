/**
 * Responsibility: Holds the page an Overview card shows and the props for its
 *   pager, at a page size the caller chooses.
 * Layer: UI. React hook over the pure paging in src/domain.
 * Dependencies: react, src/domain/overviewPanels.ts, ./DataTable (types).
 */
import { useState } from "react";
import { panelPage } from "../domain/overviewPanels";
import type { PagerProps } from "./DataTable";

/** One page of a card's rows and the props for its {@link Pager}. */
export interface PanelPaging<Row> {
  rows: Row[];
  /** For `<Pager>`, which renders nothing while one page holds every row. */
  pager: PagerProps;
}

/**
 * Pages a card's rows at `size` a page. Unlike `usePagedList` (10 a page),
 * the size can follow a neighbouring card, so the pair stays one height.
 *
 * @param rows - Every row, already in display order (most urgent first).
 * @param size - Rows a page holds; a change keeps the page, clamped to the
 *   last one.
 * @param label - Names the pager, as a screen with two pagers needs.
 * @returns The rows on the current page. A page change announces the new
 *   range to screen readers and leaves every other card as it was.
 */
export function usePanelPage<Row>(
  rows: readonly Row[],
  size: number,
  label: string,
): PanelPaging<Row> {
  const [page, setPage] = useState(1);
  const [announcement, setAnnouncement] = useState("");
  const view = panelPage(rows, page, size);
  return {
    rows: view.rows,
    pager: {
      page: view.page,
      pageCount: view.pageCount,
      rangeText: view.rangeText,
      announcement,
      label,
      className: "dash-panel-pager",
      onPage: (next) => {
        setPage(next);
        setAnnouncement(panelPage(rows, next, size).rangeText);
      },
    },
  };
}
