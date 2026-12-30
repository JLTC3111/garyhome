"use client";
import { Children, useEffect, useState, type ReactNode, type RefObject } from "react";
import { useSite } from "./site-context";

const ROWS = 20;

/** Grows with the page. With a scrollbar of its own, the list kept the page from scrolling while the pointer was over it. */
export function SubmissionRecords({ children }: { children: ReactNode }) {
  const { t } = useSite(), [shown, setShown] = useState(ROWS), rows = Children.toArray(children);
  return <>
    <div className="submission-records">{rows.slice(0, shown)}</div>
    {rows.length > shown && <button className="button button-outline submission-show-more" type="button" onClick={() => setShown(shown + ROWS)}>{t("Show more", "Xem thêm")} · {rows.length - shown}</button>}
  </>;
}

/** An opened record appears below its list, often past the edge of the screen. This shows it, and closing it leads back to its row. */
export function useOpenedRecord(id: string | undefined, heading: RefObject<HTMLHeadingElement | null>, row: RefObject<HTMLButtonElement | null>) {
  useEffect(() => {
    if (!id) return;
    const opener = row.current;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
    return () => opener?.focus();
  }, [id, heading, row]);
}
