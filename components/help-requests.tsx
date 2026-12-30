"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { RefreshCw } from "lucide-react";
import { useSite } from "./site-context";
import { SelectField } from "./select-field";
import { SubmissionRecords, useOpenedRecord } from "./submission-records";
import { CONNECT_SERVICES, HELP_KIND, HELP_STATUS, type HelpRequest } from "@/lib/help-requests";
import { UNNAMED_CUSTOMER } from "@/lib/submissions";

/** The request a staff notice points to. Every click is a new object, so the same request can be opened again. */
export type OpenHelpRequest = { id: string };

export function HelpRequests({ open }: { open?: OpenHelpRequest }) {
  const { user, demo, t } = useSite();
  if (demo) return <p className="form-info">{t("Help requests are available in the connected Studio.", "Yêu cầu hỗ trợ có trong Studio đã kết nối.")}</p>;
  return user ? <Requests key={user.id} open={open}/> : null;
}

function Requests({ open }: { open?: OpenHelpRequest }) {
  const { t, language, editorTask, notice } = useSite();
  const [rows, setRows] = useState<HelpRequest[]>([]);
  const [selected, setSelected] = useState(open?.id);
  const [opened, setOpened] = useState(open);
  const [status, setStatus] = useState("");
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<"" | "connection" | "changed">("");

  function reload() { setLoading(true); setProblem(""); setVersion(value => value + 1); }
  // A notice clicked while this page is open can be about a request that is not on the list yet.
  if (open !== opened) { setOpened(open); if (open) { setSelected(open.id); reload(); } }

  useEffect(() => {
    let current = true;
    void editorTask(async (db, signal) => {
      const { data, error } = await db.from("help_requests").select("*").order("created_at", { ascending: false }).limit(200).abortSignal(signal);
      if (error) throw error;
      return data as HelpRequest[];
    }).then(data => { if (current) setRows(data); }, () => { if (current) setProblem("connection"); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [editorTask, version]);

  const row = rows.find(item => item.id === selected);
  const heading = useRef<HTMLHeadingElement>(null), openedRow = useRef<HTMLButtonElement>(null);
  useOpenedRecord(row?.id, heading, openedRow);
  // Those that still need someone come first. Each part stays in order, newest first.
  const shown = rows.filter(item => !status || item.status === status)
    .sort((a, b) => Number(a.status === "done") - Number(b.status === "done"));
  const customer = (item: HelpRequest) => item.name || t(...UNNAMED_CUSTOMER);
  const time = (value: string) => new Date(value).toLocaleString(language === "vi" ? "vi-VN" : "en-GB", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" });

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !row) return;
    const values = new FormData(event.currentTarget);
    setBusy(true); setProblem("");
    try {
      // Saves only over the version on screen, so nobody's note is replaced unseen.
      const { data, error } = await editorTask((db, signal) => db.from("help_requests")
        .update({ status: String(values.get("status")), staff_note: String(values.get("staff_note") ?? "").trim() })
        .eq("id", row.id).eq("updated_at", row.updated_at).select("*").abortSignal(signal).maybeSingle());
      if (error) throw error;
      if (!data) { setProblem("changed"); return; }
      setRows(previous => previous.map(item => item.id === row.id ? data as HelpRequest : item));
      notice(t("Help request saved.", "Đã lưu yêu cầu hỗ trợ."));
    } catch { setProblem("connection"); } finally { setBusy(false); }
  }

  return <section className="admin-panel submission-manager">
    <div className="panel-heading">
      <div>
        <h2>{t("Help requests", "Yêu cầu hỗ trợ")}</h2>
        <p>{t("Customers who ask for help on Connect, or leave feedback there and want a reply. Contact them, then mark the request as done.", "Khách hàng cần hỗ trợ trên Connect, hoặc đã gửi phản hồi và muốn được trả lời. Hãy liên hệ với khách, rồi đánh dấu yêu cầu là đã xong.")}</p>
      </div>
      <button className="text-link" type="button" disabled={loading || busy} onClick={reload}><RefreshCw size={16}/>{t("Refresh", "Tải lại")}</button>
    </div>
    {problem && <p className="form-error" role="alert">{problem === "changed"
      ? t("A colleague has just changed this request, so nothing was saved. Copy your note, then refresh.", "Đồng nghiệp vừa thay đổi yêu cầu này nên chưa có gì được lưu. Hãy sao chép ghi chú của bạn rồi tải lại.")
      : t("Couldn’t confirm the latest data or save. Refresh before trying again.", "Chưa thể xác nhận dữ liệu hoặc lưu. Tải lại trước khi thử lại.")}</p>}
    {loading ? <p role="status">{t("Loading…", "Đang tải…")}</p> : <>
      <div className="submission-filters">
        <label className="submission-status-filter">{t("Filter by status", "Lọc theo trạng thái")}
          <SelectField value={status} onValueChange={setStatus}>
            <option value="">{t("All statuses", "Tất cả trạng thái")}</option>
            {Object.entries(HELP_STATUS).map(([value, label]) => <option key={value} value={value}>{t(...label)}</option>)}
          </SelectField>
        </label>
      </div>
      <SubmissionRecords>{shown.map(item => <button ref={selected === item.id ? openedRow : undefined} className={`submission-record ${selected === item.id ? "selected" : ""}`} type="button" disabled={busy} key={item.id} onClick={() => { setProblem(""); setSelected(item.id); }}>
        <span><strong>{customer(item)}</strong><small>{item.message ? item.message.slice(0, 120) : t(...HELP_KIND[item.kind])}</small><small>{time(item.created_at)}</small></span>
        <span className="status-badge">{t(...HELP_STATUS[item.status])}</span>
      </button>)}</SubmissionRecords>
      {!shown.length && !problem && <p className="admin-empty">{status ? t("No requests with this status.", "Không có yêu cầu nào ở trạng thái này.") : t("Requests from Connect will appear here.", "Yêu cầu từ Connect sẽ xuất hiện tại đây.")}</p>}
    </>}
    {row && <form className="editor-form submission-review-editor" key={row.id + row.updated_at} onSubmit={save}>
      <div className="submission-review-heading">
        <h3 ref={heading} tabIndex={-1}>{customer(row)}</h3>
        <p>{row.email && <a href={`mailto:${row.email}`}>{row.email}</a>}{row.email && row.phone && " · "}{row.phone && <a href={`tel:${row.phone.replace(/[^+\d]/g, "")}`}>{row.phone}</a>}</p>
        <strong>{t(...HELP_KIND[row.kind])}</strong>
      </div>
      <div className="submitted-copy">
        <p>{row.message || t("No message was left.", "Khách không để lại lời nhắn.")}</p>
        <small>{[
          `${t("Reference", "Mã tham chiếu")}: ${row.reference}`,
          `${t("Sent", "Đã gửi")}: ${time(row.created_at)}`,
          row.services.length && `${t("Service", "Dịch vụ")}: ${row.services.map(id => CONNECT_SERVICES[id] ? t(...CONNECT_SERVICES[id]) : id).join(", ")}`,
          row.representative && `${t("Helped by", "Người hỗ trợ")}: ${row.representative}`,
          row.rating && `${t("Rating", "Đánh giá")}: ${row.rating} / 5`,
        ].filter(Boolean).join("\n")}</small>
      </div>
      <label>{t("Status", "Trạng thái")}
        <SelectField name="status" defaultValue={row.status} disabled={busy}>{Object.entries(HELP_STATUS).map(([value, label]) => <option key={value} value={value}>{t(...label)}</option>)}</SelectField>
      </label>
      <label>{t("Internal note", "Ghi chú nội bộ")}<textarea name="staff_note" rows={4} maxLength={4000} defaultValue={row.staff_note} disabled={busy}/></label>
      {row.updated_at !== row.created_at && row.updated_by_name && <p className="muted small">{t("Last changed by", "Thay đổi gần nhất")}: {row.updated_by_name} · {time(row.updated_at)}</p>}
      <div className="property-order-actions">
        <button data-button-variant="save" className="button" type="submit" disabled={busy}>{busy ? t("Saving…", "Đang lưu…") : t("Save", "Lưu")}</button>
        <button className="button button-outline" type="button" disabled={busy} onClick={() => setSelected(undefined)}>{t("Close", "Đóng")}</button>
      </div>
    </form>}
  </section>;
}
