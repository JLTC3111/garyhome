"use client";

import { useDeferredValue, useId, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Search, SlidersHorizontal } from "lucide-react";
import { useSite } from "./site-context";
import { useSearchableListings } from "./use-listing-parts";
import { SelectField } from "./select-field";
import { Disclosure } from "./motion-primitives/disclosure";
import { AMENITIES, amenityLabel, canonicalAmenity, propertyTitle, RENTAL_TYPES, typeLabel } from "@/lib/rentals";
import { budgetForCurrency, filterProperties, propertyMatchExcerpt, propertySearchTerms, searchFilters, type Filters, type SearchBudget } from "@/lib/property-search";
import type { Property } from "@/lib/types";
import { currencyValue } from "@/lib/currency";
import { localizedPath } from "@/lib/localized-routes";
import { CurrencySwitcher } from "./currency-switcher";
import { KeywordHighlight } from "./keyword-highlight";
import Link from "./localized-link";

function BudgetField({ budget, onChange }: { budget: SearchBudget; onChange: (next: SearchBudget) => void }) {
  const {t,language,currency}=useSite();
  const [lower,upper]=budget.currency==="VND"?[15_000_000,25_000_000]:[600,1000];
  const format=(amount:number)=>budget.currency==="VND"?t(`${amount/1_000_000}M`,`${amount/1_000_000} triệu`):`$${amount.toLocaleString(language==="vi"?"vi-VN":"en-US")}`;
  const presets=[
    {min:"",max:String(lower),label:`${t("Up to","Đến")} ${format(lower)}`},
    {min:String(lower),max:String(upper),label:`${format(lower)}–${format(upper)}`},
    {min:String(upper),max:"",label:`${format(upper)}+`},
  ];
  return <fieldset className="rental-budget">
    <legend>{t("Monthly budget","Ngân sách tháng")} <span>· {budget.currency}</span></legend>
    <input type="hidden" name="currency" value={budget.currency}/>
    <div className="rental-budget-controls">
      <div className="rental-budget-inputs">
        {([['min',t("Min","Từ"),t("Minimum rental price in ","Giá thuê tối thiểu · ")],['max',t("Max","Đến"),t("Maximum rental price in ","Giá thuê tối đa · ")]] as const).map(([key,shortLabel,label])=>
          <label key={key}><span>{shortLabel}</span>
            <input name={key} type="number" min="0" step={budget.currency==="VND"?"1":"0.01"} value={budget[key]}
              onChange={event=>onChange({...budget,[key]:event.target.value})} aria-label={label+budget.currency}/>
          </label>)}
      </div>
      <div className="rental-search-pills" role="group" aria-label={t("Budget presets","Mức ngân sách gợi ý")}>
        {presets.map(({min,max,label})=>{
          const active=budget.min===min&&budget.max===max;
          return <button key={label} type="button" aria-pressed={active}
            onClick={()=>onChange({currency:budget.currency,min:active?"":min,max:active?"":max})}>{label}</button>;
        })}
      </div>
    </div>
    {budget.currency!==currency&&<p className="rental-budget-note" role="status">{t(`Exchange rate unavailable. Budget is in ${budget.currency}.`,`Chưa có tỷ giá. Ngân sách đang tính bằng ${budget.currency}.`)}</p>}
  </fieldset>;
}

function KeywordResults({ results, query, busy, pending, failed, id }: { results: Property[]; query: string; busy: boolean; pending: boolean; failed: boolean; id: string }) {
  const {t,language,content}=useSite();
  const terms=propertySearchTerms(query);
  const limit=4;
  return <section className="rental-keyword-results" id={id} aria-label={t("Keyword matches","Kết quả theo từ khóa")} aria-busy={busy||pending}>
    <p role="status">{pending
      ? t("Checking listing descriptions…","Đang tìm trong phần mô tả…")
      : results.length
      ? t(`${results.length} ${results.length===1?"matching rental":"matching rentals"}`,`${results.length} nhà cho thuê phù hợp`)
      : t("No rentals match these keywords and filters.","Không có nhà cho thuê phù hợp với từ khóa và bộ lọc.")}</p>
    {failed&&<p className="rental-budget-note">{t("Full descriptions couldn’t be searched. These results match titles, areas and amenities.","Chưa thể tìm trong phần mô tả chi tiết. Kết quả này dựa trên tiêu đề, khu vực và tiện nghi.")}</p>}
    {results.length>0&&<ul>{results.slice(0,limit).map(property=>{
      const area=content.neighbourhoods.find(n=>n.slug===property.district_slug)?.name||property.address;
      const title=propertyTitle(property,language,area,false);
      const excerpt=propertyMatchExcerpt(property,terms,title,area,language);
      const address=property.address&&property.address!==area?`${property.address} · ${area}`:area;
      return <li key={property.id}><Link href={`/homes/${property.slug}`}>
        <strong><KeywordHighlight text={title} terms={terms}/></strong>
        {address&&<span><KeywordHighlight text={address} terms={terms}/></span>}
        {excerpt&&<span><KeywordHighlight text={excerpt} terms={terms}/></span>}
      </Link></li>;
    })}</ul>}
    {results.length>limit&&<button type="submit" className="text-link">{t("View all results","Xem tất cả kết quả")}<ArrowRight size={16} aria-hidden="true"/></button>}
  </section>;
}

export function SearchForm({ compact = false, initial = {}, action = "/homes", showSuggestions = false, savedOnly = false }: {
  compact?: boolean; initial?: Filters; action?: string; showSuggestions?: boolean; savedOnly?: boolean;
}) {
  const { t, content, language, currency = "USD", exchangeRate, saved } = useSite();
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), keyword = useRef<HTMLInputElement>(null);
  const router = useRouter(), [searching, startSearch] = useTransition();
  const destination = localizedPath(action, language);
  const [advanced, setAdvanced] = useState(Boolean(initial.amenity));
  const [draft, setDraft] = useState<Filters>(() => ({ ...initial, currency: initial.min || initial.max ? currencyValue(initial.currency) : currency }));
  const [editedKeyword, setEditedKeyword] = useState(false);
  const deferred = useDeferredValue(draft);
  // The descriptions download only once someone starts a keyword search.
  const { listings, pending, failed } = useSearchableListings(content, editedKeyword ? draft.q || "" : "");
  const matches = useMemo(() => {
    if (!editedKeyword || !deferred.q?.trim()) return null;
    const filters = { ...deferred, ...budgetForCurrency(deferred, currency, exchangeRate) };
    const properties = savedOnly ? listings.filter(property => saved.includes(property.id)) : listings;
    return filterProperties(properties, filters, { currency, exchangeRate, neighbourhoods: content.neighbourhoods });
  }, [editedKeyword, deferred, currency, exchangeRate, savedOnly, saved, listings, content.neighbourhoods]);
  const budget = budgetForCurrency(draft, currency, exchangeRate);
  const changeBudget = (next: SearchBudget) => setDraft(previous => ({ ...previous, ...next }));
  const setFilter = (key: keyof Filters, value: string) => setDraft(previous => ({ ...previous, [key]: value }));
  const amenities = useMemo(() => [...new Set([...Object.keys(AMENITIES), ...content.properties.flatMap(p => p.amenities.map(canonicalAmenity))])], [content.properties]);
  const selected = [...new Set((draft.amenity || "").split(",").filter(Boolean).map(canonicalAmenity))];
  const balcony = selected.includes("Balcony");
  const showMatches = matches !== null && !!draft.q?.trim();
  const applied = searchFilters.some(key => Boolean(initial[key]?.trim()));
  const canReset = applied || searchFilters.some(key => Boolean(draft[key]?.trim()));

  function toggleAmenity(value: string) {
    setFilter("amenity", (selected.includes(value) ? selected.filter(item => item !== value) : [...selected, value]).join(","));
  }

  function reset() {
    setDraft({ currency });
    setEditedKeyword(false);
    setAdvanced(false);
    if (applied) startSearch(() => router.push(destination, { scroll: false }));
    else keyword.current?.focus({ preventScroll: true });
  }

  return <div className={`rental-search${compact ? " rental-search-compact" : ""}`}>
    <form className="rental-search-form" action={destination} method="get" aria-labelledby={`${id}-heading`} onSubmit={event => {
      event.preventDefault();
      if (searching) return;
      const query = new URLSearchParams();
      new FormData(event.currentTarget).forEach((value, key) => {
        if (typeof value === "string" && value.trim()) query.append(key, value.trim());
      });
      startSearch(() => router.push(query.size ? `${destination}?${query}` : destination));
    }}>
      <div className="rental-search-heading"><h2 id={`${id}-heading`}>{t("Find Your Rental", "Tìm nhà cho thuê")}</h2><CurrencySwitcher/></div>
      <label className="rental-keyword-field">
        <span className="sr-only">{t("Search by keyword", "Tìm theo từ khóa")}</span><Search size={18} aria-hidden="true"/>
        <input ref={keyword} name="q" type="search" value={draft.q || ""} maxLength={200} aria-controls={showMatches ? `${id}-results` : undefined}
          onChange={event => { setEditedKeyword(true); setFilter("q", event.target.value); }}
          placeholder={t("Street, area or amenity", "Đường, khu vực, tiện ích")}/>
      </label>
      {showMatches && <KeywordResults results={matches} query={deferred.q || ""} busy={draft !== deferred || searching} pending={pending} failed={failed} id={`${id}-results`}/>}
      <div className="rental-search-filters">
        <label><span>{t("District", "Khu vực")}</span><SelectField name="district" popupClassName="rental-search-popup" value={draft.district || ""} onValueChange={value => setFilter("district", value)} aria-label={t("District", "Khu vực")}>
          <option value="">{t("Any district", "Tất cả")}</option>{content.neighbourhoods.map(n => <option key={n.slug} value={n.slug}>{n.name}</option>)}
        </SelectField></label>
        <label><span>{t("Property type", "Loại hình")}</span><SelectField name="type" popupClassName="rental-search-popup" value={draft.type || ""} onValueChange={value => setFilter("type", value)} aria-label={t("Property type", "Loại hình")}>
          <option value="">{t("Any type", "Tất cả")}</option>{RENTAL_TYPES.map(type => <option key={type} value={type}>{typeLabel(type, language)}</option>)}
        </SelectField></label>
        <label><span>{t("Bedrooms", "Phòng ngủ")}</span><SelectField name="beds" popupClassName="rental-search-popup" value={draft.beds || ""} onValueChange={value => setFilter("beds", value)} aria-label={t("Bedrooms", "Phòng ngủ")}>
          <option value="">{t("Any", "Tất cả")}</option><option value="0">Studio</option>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}+</option>)}
        </SelectField></label>
        <label><span>{t("Bathrooms", "Phòng tắm")}</span><SelectField name="baths" popupClassName="rental-search-popup" value={draft.baths || ""} onValueChange={value => setFilter("baths", value)} aria-label={t("Bathrooms", "Phòng tắm")}>
          <option value="">{t("Any", "Tất cả")}</option>{[1, 2, 3, 4].map(n => <option key={n} value={n}>{n}+</option>)}
        </SelectField></label>
        <label><span>{t("Listing ID", "Mã tin")}</span><input name="id" type="search" value={draft.id || ""} onChange={event => setFilter("id", event.target.value)} placeholder="GH-05" maxLength={80} autoComplete="off" spellCheck={false}/></label>
      </div>
      <BudgetField budget={budget} onChange={changeBudget}/>
      <div className="rental-search-refinements">
        <div className="rental-search-actions">
          <button ref={trigger} type="button" className="rental-more-filters" onClick={() => setAdvanced(!advanced)} id={`${id}-trigger`} aria-expanded={advanced} aria-controls={`${id}-panel`}
            aria-label={selected.length ? t(`More filters, ${selected.length} selected`, `Bộ lọc khác, đã chọn ${selected.length}`) : undefined}>
            <SlidersHorizontal size={17} aria-hidden="true"/>{t("More filters", "Bộ lọc khác")}{selected.length > 0 && <span aria-hidden="true">{selected.length}</span>}
          </button>
          {canReset && <button type="button" className="rental-search-reset" onClick={reset} disabled={searching}>{t("Reset", "Đặt lại")}</button>}
          {showSuggestions && <div className="rental-search-suggestions">
            <span>{t("Try", "Gợi ý")}</span>
            <div className="rental-search-pills" role="group" aria-label={t("Search suggestions", "Gợi ý tìm kiếm")}>
              {content.neighbourhoods.filter(area => area.slug === "tay-ho" || area.slug === "ba-dinh").map(area => <button key={area.slug} type="button" aria-pressed={draft.district === area.slug} onClick={() => setFilter("district", draft.district === area.slug ? "" : area.slug)}>{area.name}</button>)}
              <button type="button" aria-pressed={balcony} onClick={() => toggleAmenity("Balcony")}>{t("A balcony, please", "Có ban công")}</button>
            </div>
          </div>}
        </div>
        <Disclosure open={advanced} id={`${id}-panel`} labelledBy={`${id}-trigger`}>
          <fieldset className="rental-amenities-filter" onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); setAdvanced(false); trigger.current?.focus(); } }}>
            <legend>{t("Amenities · match all selected", "Tiện nghi · có tất cả mục đã chọn")}</legend>
            {amenities.map(value => <label key={value}><input type="checkbox" name="amenity" value={value} checked={selected.includes(value)} onChange={() => toggleAmenity(value)}/>{amenityLabel(value, language)}</label>)}
          </fieldset>
        </Disclosure>
      </div>
      <button className="button rental-search-submit" type="submit" disabled={searching}>{searching ? t("Searching…", "Đang tìm…") : t("Find a rental", "Tìm nhà thuê")}<ArrowRight size={17} aria-hidden="true"/></button>
      <span className="sr-only" role="status">{searching ? t("Searching rentals…", "Đang tìm nhà cho thuê…") : ""}</span>
    </form>
  </div>;
}
