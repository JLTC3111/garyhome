"use client";
import { useDeferredValue, useMemo, useState } from "react";
import { CheckCircle2, AlertTriangle, CircleAlert, Monitor, Smartphone, Search } from "lucide-react";
import { analyzeContent, contentStatistics } from "@/lib/seo-analysis/content";
import { localizeContentFinding, seoSeverity, seoText } from "@/lib/seo-analysis/localization";
import type { ContentInput } from "@/lib/seo-analysis/types";
import { useSite } from "./site-context";

export function SeoEditorPanel({ inputs, note }: { inputs: ContentInput[]; note?: string }) {
  const { language: studioLanguage } = useSite();
  const text = (key: Parameters<typeof seoText>[0]) => seoText(key, studioLanguage);
  const [language, setLanguage] = useState<string>(studioLanguage);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [keywords, setKeywords] = useState<Record<string, string>>({});
  const current = inputs.find(input => (input.language || "en") === language) || inputs[0];
  const contentLanguage = current?.language || "en";
  const keyword = keywords[contentLanguage] || "";
  const deferred = useDeferredValue(current);
  // Keep one snapshot for the preview and its checks, and switch languages together.
  const checked = deferred?.language === current?.language ? deferred : current;
  const analysis = useMemo(() => {
    if (!checked) return null;
    const input = { ...checked, focusKeyword: keyword };
    return { result: analyzeContent(input), stats: contentStatistics(input) };
  }, [checked, keyword]);
  if (!current || !checked || !analysis) return null;

  const { result, stats } = analysis;
  const hasIssues = result.findings.some(f => f.severity === "critical" || f.severity === "warning");
  let displayUrl = checked.url;
  if (displayUrl) {
    try {
      const url = new URL(displayUrl);
      displayUrl = `${url.hostname}${url.pathname === "/" ? "" : url.pathname.replaceAll("/", " › ")}`;
    } catch { /* Display a relative draft path as supplied. */ }
  }
  return <section className="seo-editor-panel" aria-label={text("liveLabel")}>
    <header className="seo-editor-heading">
      <div><span className="eyebrow">{text("category")}</span><h3>{text("liveTitle")}</h3></div>
      <span className={`seo-editor-score ${hasIssues ? "seo-warning" : "seo-passed"}`}>
        <span className="sr-only">{text("scoreLabel")} </span>{result.score ?? "—"}
        {result.score !== null && <small> / 100</small>}
      </span>
    </header>
    <p className="seo-editor-muted">{text("methodology")}</p>
    <div className="seo-editor-controls">
      <label>{text("contentLanguage")}
        <select value={contentLanguage} onChange={event => setLanguage(event.target.value)}>
          {inputs.map(value => {
            const optionLanguage = value.language || "en";
            const label = optionLanguage === "vi" ? text("vietnamese") : optionLanguage === "en" ? text("english") : optionLanguage;
            return <option value={optionLanguage} key={optionLanguage}>{label}</option>;
          })}
        </select>
      </label>
      <label>{text("focusTopic")}
        <input maxLength={160} value={keyword} onChange={event => {
          const value = event.target.value;
          setKeywords(previous => ({ ...previous, [contentLanguage]: value }));
        }} placeholder={text("focusPlaceholder")}/>
      </label>
    </div>
    <div className="seo-editor-preview-header"><strong><Search size={15} aria-hidden="true"/>{text("searchPreview")}</strong><div role="group" aria-label={text("previewDevice")}><button type="button" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}><Monitor size={15} aria-hidden="true"/>{text("desktop")}</button><button type="button" aria-pressed={device === "mobile"} onClick={() => setDevice("mobile")}><Smartphone size={15} aria-hidden="true"/>{text("mobile")}</button></div></div>
    <div className={`seo-search-preview seo-search-preview-${device}`}>
      <div className="seo-search-brand">Gary Home</div>
      <div className="seo-search-url">{displayUrl || text("urlPlaceholder")}</div>
      <div className="seo-search-title" lang={checked.title ? checked.language : studioLanguage}>{checked.title || text("titlePlaceholder")}</div>
      <p lang={checked.description ? checked.language : studioLanguage}>{checked.description || text("descriptionPlaceholder")}</p>
    </div>
    <p className="seo-editor-muted">{text("previewNote")}</p>
    <div className="seo-editor-statistics"><span>{[...checked.title].length} {text("titleCharacters")}</span><span>{[...checked.description].length} {text("descriptionCharacters")}</span><span>{stats.words} {text("wordSegments")}</span></div>
    {note && <p className="seo-editor-muted">{note}</p>}
    <div className="seo-editor-findings">{result.findings.map(rawFinding => {
      const finding = localizeContentFinding(rawFinding, studioLanguage);
      return <details className={`seo-editor-finding seo-${finding.severity}`} key={finding.id}><summary>{finding.severity === "passed" ? <CheckCircle2 size={17} aria-hidden="true"/> : finding.severity === "critical" ? <CircleAlert size={17} aria-hidden="true"/> : <AlertTriangle size={17} aria-hidden="true"/>}<strong>{finding.title}</strong><small>{seoSeverity(finding.severity, studioLanguage)}</small></summary><div><p>{finding.explanation}</p><p><strong>{text("suggestedAction")}: </strong>{finding.recommendation}</p>{finding.evidence && <pre>{finding.evidence}</pre>}</div></details>;
    })}</div>
    <p className="seo-editor-muted">{text("reviewNote")}</p>
  </section>;
}
