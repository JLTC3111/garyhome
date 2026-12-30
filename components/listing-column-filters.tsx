"use client";

import { useEffect, useId, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Calendar, Filter, MapPin, Search, Tag, UserRound, type LucideIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { LISTING_DISTRICT_LIMIT, listingDateBound, listingPriceBound, toggleListingDistrict, type ListingCreatedSort, type ListingPriceSort } from "@/lib/listing-table";
import { HOVER_CLOSE_DELAY, HOVER_OPEN_DELAY } from "@/lib/studio-hover";
import { hanoiToday } from "@/lib/submissions";
import type { Neighbourhood, PriceCurrency } from "@/lib/types";

type Text = (message: string, values?: Record<string, string | number>) => string;
const statuses = ["published", "draft", "archived"] as const;

// Milliseconds. A filter someone has clicked or typed in waits longer before it closes, so they can
// come back to it from the browser's calendar or after the table has changed size.
const CLOSE_DELAY_IN_USE = 600;

/** Opens when the mouse rests on the icon and closes when it moves away. Touch and keyboard use a click. */
function ColumnFilter({ icon: Icon, label, active, children }: { icon: LucideIcon; label: string; active: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const opening = useRef<number | undefined>(undefined), lastPoint = useRef("");
  // The mouse is on the icon. Each visit opens the filter once, so Escape or a click can close it.
  const onIcon = useRef(false);
  // The mouse opened or closed the filter, so the typing cursor stays where it is.
  const keepFocus = useRef(false);

  useEffect(() => () => window.clearTimeout(opening.current), []);
  useEffect(() => {
    if (!open) return;
    let entered = onIcon.current || keepFocus.current, used = !keepFocus.current, closing: number | undefined;
    const inside = (event: Event) => [button, panel].some(part => part.current?.contains(event.target as Node));
    const stay = () => { window.clearTimeout(closing); closing = undefined; };
    const close = () => { keepFocus.current = true; setOpen(false); };
    const closeSoon = () => { closing ??= window.setTimeout(close, used ? CLOSE_DELAY_IN_USE : HOVER_CLOSE_DELAY); };
    const move = (event: PointerEvent) => {
      const point = `${event.clientX},${event.clientY}`;
      // Filtering resizes the table, which can slide the filter away from a mouse that is not moving.
      if (event.pointerType !== "mouse" || event.buttons || point === lastPoint.current) return;
      lastPoint.current = point;
      if (inside(event)) { entered = true; stay(); }
      else if ((event.target as Element).closest(".listing-column-filter")) close();
      else if (entered) closeSoon();
    };
    // The browser's own calendar is not part of the page, so a filter in use stays open.
    const leavePage = (event: PointerEvent) => { if (event.pointerType === "mouse" && !used) closeSoon(); };
    const use = (event: Event) => { if (inside(event)) { used = true; stay(); } };
    const page = document.documentElement;
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerdown", use);
    document.addEventListener("keydown", use);
    page.addEventListener("pointerleave", leavePage);
    return () => {
      stay();
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerdown", use);
      document.removeEventListener("keydown", use);
      page.removeEventListener("pointerleave", leavePage);
    };
  }, [open]);

  const hover = (event: ReactPointerEvent) => {
    if (event.pointerType !== "mouse") return;
    const arrived = !onIcon.current;
    onIcon.current = true;
    if (open) return;
    lastPoint.current = `${event.clientX},${event.clientY}`;
    if (arrived && !event.buttons) opening.current = window.setTimeout(() => { keepFocus.current = true; setOpen(true); }, HOVER_OPEN_DELAY);
  };
  const leave = () => { onIcon.current = false; window.clearTimeout(opening.current); };
  const click = (event: ReactMouseEvent) => {
    window.clearTimeout(opening.current);
    if (!open || !keepFocus.current) return;
    // Hovering has already opened it. The click goes to the first field instead of closing it again.
    event.preventDefault();
    keepFocus.current = false;
    panel.current?.querySelector<HTMLElement>("input:enabled,button")?.focus({ preventScroll: true });
  };
  const holdFocus = (event: Event) => { if (keepFocus.current) event.preventDefault(); };

  return <Popover open={open} onOpenChange={next => {
    keepFocus.current = !next && !panel.current?.contains(document.activeElement);
    setOpen(next);
  }}>
    <PopoverTrigger asChild>
      <button ref={button} type="button" className="listing-column-filter" data-active={active ? "true" : "false"} aria-label={label}
        onPointerMove={hover} onPointerLeave={leave} onClick={click}>
        <Icon size={13} aria-hidden="true"/>
      </button>
    </PopoverTrigger>
    <PopoverContent ref={panel} className="listing-column-popover" align="start" side="bottom" sideOffset={6} collisionPadding={12} aria-label={label}
      onOpenAutoFocus={holdFocus} onCloseAutoFocus={holdFocus}
      // The icon belongs to the filter. Escape still returns to it after a click on it.
      onInteractOutside={event => { if (button.current?.contains(event.target as Node)) event.preventDefault(); }}>
      {children}
    </PopoverContent>
  </Popover>;
}

function SortChoices<Sort extends string>({ legend, choices, sort, note, onSort }: {
  legend: string; choices: readonly { value: Sort; label: string }[]; sort: Sort | ""; note: string; onSort: (sort: Sort) => void;
}) {
  const name = useId();
  return <fieldset>
    <legend>{legend}</legend>
    {choices.map(({ value, label }) => {
      // Price and created date can sort the table together, and the one picked last comes
      // first. onClick also hears a click on the choice that is already on.
      const choose = () => onSort(value);
      return <label key={value}><input type="radio" name={name} checked={sort === value} onChange={choose} onClick={choose}/>{label}</label>;
    })}
    {note && <p>{note}</p>}
  </fieldset>;
}

export function ListingPriceFilter({ sort, note, min, max, currency, onSort, onMin, onMax, onReset, text }: {
  sort: ListingPriceSort; note: string; min: string; max: string; currency: PriceCurrency;
  onSort: (sort: ListingPriceSort) => void; onMin: (value: string) => void; onMax: (value: string) => void; onReset: () => void; text: Text;
}) {
  const active = sort !== "" || listingPriceBound(min) !== null || listingPriceBound(max) !== null;
  const bound = (value: string) => value === "" || (Number.isFinite(Number(value)) && Number(value) >= 0);
  return <ColumnFilter icon={Tag} label={text(active ? "Price filter, active" : "Filter price")} active={active}>
    <SortChoices legend={text("Sort by price")} sort={sort} note={note} onSort={onSort}
      choices={[{ value: "low", label: text("Lowest First") }, { value: "high", label: text("Highest First") }]}/>
    <fieldset>
      <legend>{text("Monthly price · {currency}", { currency })}</legend>
      <div className="listing-price-range">
        <label>{text("Min / month")}<input type="number" min={0} step={currency === "VND" ? 1 : "any"} inputMode={currency === "VND" ? "numeric" : "decimal"} autoComplete="off" value={min} onChange={event => { if (bound(event.target.value)) onMin(event.target.value); }}/></label>
        <label>{text("Max / month")}<input type="number" min={0} step={currency === "VND" ? 1 : "any"} inputMode={currency === "VND" ? "numeric" : "decimal"} autoComplete="off" value={max} onChange={event => { if (bound(event.target.value)) onMax(event.target.value); }}/></label>
      </div>
      <p>{text("Applies to monthly rents.")}</p>
    </fieldset>
    <button type="button" className="listing-filter-reset" onClick={onReset}>{text("Reset")}</button>
  </ColumnFilter>;
}

export function ListingStatusFilter({ status, onStatus, text }: { status: string; onStatus: (status: string) => void; text: Text }) {
  const name = useId();
  return <ColumnFilter icon={Filter} label={text(status ? "Status filter, active" : "Filter status")} active={status !== ""}>
    <fieldset>
      <legend>{text("Filter by status")}</legend>
      <label><input type="radio" name={name} checked={status === ""} onChange={() => onStatus("")}/>{text("All")}</label>
      {statuses.map(value => <label key={value}><input type="radio" name={name} checked={status === value} onChange={() => onStatus(value)}/>{text(value)}</label>)}
    </fieldset>
    <button type="button" className="listing-filter-reset" onClick={() => onStatus("")}>{text("Clear filter")}</button>
  </ColumnFilter>;
}

export function ListingNeighbourhoodFilter({ districts, neighbourhoods, onDistricts, text }: {
  districts: readonly string[]; neighbourhoods: readonly Pick<Neighbourhood, "slug" | "name">[]; onDistricts: (districts: string[]) => void; text: Text;
}) {
  const full = districts.length >= LISTING_DISTRICT_LIMIT;
  return <ColumnFilter icon={MapPin} label={text(districts.length ? "Neighbourhood filter, active" : "Filter neighbourhood")} active={districts.length > 0}>
    <fieldset>
      <legend>{text("Filter by neighbourhood · up to {count}", { count: LISTING_DISTRICT_LIMIT })}</legend>
      {neighbourhoods.map(({ slug, name }) => {
        const checked = districts.includes(slug);
        return <label key={slug}><input type="checkbox" checked={checked} disabled={full && !checked} onChange={() => onDistricts(toggleListingDistrict(districts, slug))}/>{name}</label>;
      })}
    </fieldset>
    <button type="button" className="listing-filter-reset" onClick={() => onDistricts([])}>{text("Clear filter")}</button>
  </ColumnFilter>;
}

export function ListingPosterFilter({ poster, onPoster, text }: { poster: string; onPoster: (name: string) => void; text: Text }) {
  const active = poster.trim() !== "";
  return <ColumnFilter icon={UserRound} label={text(active ? "Posted by filter, active" : "Filter posted by")} active={active}>
    <label className="listing-poster-search"><Search size={14} aria-hidden="true"/>
      <input type="search" autoComplete="off" autoCorrect="off" spellCheck={false} aria-label={text("Search by name")} placeholder={text("Search by name")} value={poster} onChange={event => onPoster(event.target.value)}/></label>
    <button type="button" className="listing-filter-reset" onClick={() => onPoster("")}>{text("Clear filter")}</button>
  </ColumnFilter>;
}

export function ListingCreatedFilter({ sort, note, from, to, onSort, onFrom, onTo, onReset, text }: {
  sort: ListingCreatedSort; note: string; from: string; to: string;
  onSort: (sort: ListingCreatedSort) => void; onFrom: (value: string) => void; onTo: (value: string) => void; onReset: () => void; text: Text;
}) {
  const active = sort !== "" || listingDateBound(from) !== null || listingDateBound(to) !== null;
  const today = hanoiToday();
  return <ColumnFilter icon={Calendar} label={text(active ? "Created at filter, active" : "Filter created at")} active={active}>
    <SortChoices legend={text("Sort by created date")} sort={sort} note={note} onSort={onSort}
      choices={[{ value: "latest", label: text("Latest First") }, { value: "earliest", label: text("Earliest First") }]}/>
    <fieldset>
      <legend>{text("Filter by created date")}</legend>
      <div className="listing-price-range listing-date-range">
        <label>{text("From date")}<input type="date" min="2000-01-01" max={today} value={from} onChange={event => onFrom(event.target.value)}/></label>
        <label>{text("To date")}<input type="date" min="2000-01-01" max={today} value={to} onChange={event => onTo(event.target.value)}/></label>
      </div>
      <p>{text("Includes both dates, in Hanoi time (GMT+7).")}</p>
    </fieldset>
    <button type="button" className="listing-filter-reset" onClick={onReset}>{text("Reset")}</button>
  </ColumnFilter>;
}
