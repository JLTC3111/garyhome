"use client";
import Link from "./localized-link";
import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useSite } from "./site-context";
import { LOCAL_STAFF_HOST } from "@/lib/site-origin";
import { closeOnEscape, followMouse, HOVER_CLOSE_DELAY, openAfterRest } from "@/lib/studio-hover";
import { GaryAppsDirectory, GaryAppsMenu } from "@/shared/gary-apps/gary-apps";
import { connectGaryApps, type GaryRuntimeProps } from "@/shared/gary-apps/client.js";

const renderLink: NonNullable<Parameters<typeof GaryAppsDirectory>[0]["renderLink"]> = props => props.href.startsWith("/") ? <Link {...props}/> : <a {...props}/>;

function SharedGaryApps(props: GaryRuntimeProps) {
  const target = useRef<HTMLDivElement>(null);
  const connection = useRef<ReturnType<typeof connectGaryApps> | null>(null);
  const initial = useRef(props);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!target.current) return;
    // The built-in menu works on the development staff origin over HTTP.
    if (process.env.NODE_ENV === "development" && window.location.protocol === "http:" && window.location.hostname === LOCAL_STAFF_HOST) return;
    connection.current = connectGaryApps(target.current, initial.current, {
      // Preview and production Home serve their own release. Other sites use garyhome.vn.
      manifestUrl: new URL("/shared/gary-apps/v1/manifest.json", window.location.origin).href,
      onReady: () => setReady(true),
      isBusy: () => {
        const parent = target.current?.parentElement;
        return !!parent?.querySelector("details[open]") || !!(parent?.contains(document.activeElement) && document.activeElement?.closest(".gary-apps-menu"));
      },
    });
    return () => { connection.current?.unmount(); connection.current = null; };
  }, []);
  useEffect(() => {
    connection.current?.update({ kind: props.kind, language: props.language, currentApp: props.currentApp, className: props.className, onFollow: props.onFollow, onOpen: props.onOpen, onOpenChange: props.onOpenChange, hover: props.hover, suspended: props.suspended });
  }, [props.kind, props.language, props.currentApp, props.className, props.onFollow, props.onOpen, props.onOpenChange, props.hover, props.suspended]);
  const Fallback = props.kind === "directory" ? GaryAppsDirectory : GaryAppsMenu;
  return <>{!ready && <Fallback {...props} renderLink={renderLink}/>}<div ref={target} style={{ display: "contents" }} data-gary-apps-remote="home"/></>;
}

export function ServiceAppsSection({ className = "" }: { className?: string }) {
  const { language } = useSite();
  return <SharedGaryApps kind="directory" language={language} currentApp="home" className={className}/>;
}

export function ServiceAppsMenu({ className = "", onFollow, onOpen, onOpenChange, hover = false, suspended = false }: { className?: string; onFollow?: () => void; onOpen?: () => void; onOpenChange?: (open: boolean) => void; hover?: boolean; suspended?: boolean }) {
  const { language } = useSite();
  return <SharedGaryApps kind="menu" language={language} currentApp="home" className={className} onFollow={onFollow} onOpen={onOpen} onOpenChange={onOpenChange} hover={hover} suspended={suspended}/>;
}

/** The menu in the staff portal's top bar. The shared menu can open on hover too, but it opens at once and
 *  the next click closes it again. */
export function StudioAppsMenu() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null), timer = useRef<number | undefined>(undefined), fromHover = useRef(false);
  const changed = useCallback((next: boolean) => { if (!next) fromHover.current = false; setOpen(next); }, []);
  const show = useCallback((next: boolean) => {
    const menu = root.current?.querySelector("details");
    if (!menu || menu.open === next) return;
    fromHover.current = next;
    // The shared menu follows its own <details>, so this works with every release of it.
    menu.open = next;
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(followMouse, []);
  useEffect(() => open ? closeOnEscape(root, () => show(false)) : undefined, [open, show]);
  function enter(event: ReactPointerEvent) {
    if (event.pointerType !== "mouse") return;
    window.clearTimeout(timer.current);
    if (!open) openAfterRest(event, timer, root, () => show(true));
  }
  function leave(event: ReactPointerEvent) {
    if (event.pointerType !== "mouse") return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => show(false), HOVER_CLOSE_DELAY);
  }
  function click(event: ReactMouseEvent) {
    if (!(event.target as Element).closest("summary")) return;
    window.clearTimeout(timer.current);
    if (!fromHover.current) return;
    // Hovering has already opened it. The click must not close it again.
    fromHover.current = false;
    event.preventDefault();
    event.stopPropagation();
  }
  return <div ref={root} style={{ display: "contents" }} onPointerEnter={enter} onPointerLeave={leave} onClickCapture={click}>
    <ServiceAppsMenu className="gary-apps-menu--studio" onOpenChange={changed}/>
  </div>;
}
