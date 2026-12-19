"use client";

// Adapted from React Bits Status Mark. See THIRD_PARTY_NOTICES.md.
type StatusMarkStatus = "running" | "done" | "failed";

export function StatusMark({ status, progress }: { status: StatusMarkStatus; progress?: number }) {
  const determinate = status === "running" && typeof progress === "number" && Number.isFinite(progress);
  const indeterminate = status === "running" && !determinate;
  const arc = status !== "running" ? 1 : determinate ? Math.min(1,Math.max(0,progress)) : .68;

  return <svg className="status-mark" data-status={status} data-indeterminate={indeterminate||undefined}
    width={32} height={32} viewBox="0 0 24 24" aria-hidden="true">
    <circle className="status-mark-track" cx="12" cy="12" r="9"/>
    <g className="status-mark-orbit">
      <circle className="status-mark-ring" cx="12" cy="12" r="9" pathLength={1}
        strokeDasharray={`${arc} ${1-arc}`} transform="rotate(-90 12 12)"/>
    </g>
    <path className="status-mark-check" d="M7.5 12.25 10.5 15.25 16.75 8.75" pathLength={1}/>
    <path className="status-mark-cross" d="M8.5 8.5 15.5 15.5M15.5 8.5 8.5 15.5" pathLength={1}/>
  </svg>;
}
