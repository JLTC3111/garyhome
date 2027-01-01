"use client";
import { FormValidationMessages } from "./form-validation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { usePathname, useRouter } from "next/navigation";
import { SwipeToast, type ToastTone } from "./swipe-toast";
import { forgetAvailability } from "@/lib/staff-availability";
import { emailLinkIssue, emailTokenLink, passwordLinkEvidence, staffPasswordReminderRemaining, staffPasswordReminderDismissalKey, type PasswordLink, type EmailLinkIssue, type EmailTokenLink } from "@/lib/password-actions";
import type { Content, Enquiry, ExchangeRate, Language, PriceCurrency, PropertyOrders, PropertyOrderScope } from "@/lib/types";
import { LANGUAGE_COOKIE, languageValue, persistLanguage, readLanguagePreference } from "@/lib/language";
import { localizedPath, localizedRoute, isPublicPagePath } from "@/lib/localized-routes";
import { CURRENCY_COOKIE, currencyValue, persistCurrency, usableExchangeRate } from "@/lib/currency";
import { studioText } from "@/lib/studio-i18n";
import { browserClient, publicBrowserClient } from "@/lib/browser-client";
import type { PublicBackend } from "@/lib/public-backend";
import { watchHomeSessionStorage } from "@/lib/home-session-bridge";
import { completeListingPage, coversListingPage, isListingPage, publicContentPath, readPublishedContent, readSharedContent } from "@/lib/public-content";
import { installRecoveryEvents } from "@/lib/recovery-events";
import { fetchWithDeadline, request } from "@/lib/requests";
import { SessionRecovery, type SessionPhase, type SessionState } from "@/lib/session-recovery";
import { customerError, loadStudioEnquiries } from "@/lib/customer-data";
import { contentAssets } from "@/lib/content-assets";
import { propertyOrders } from "@/lib/property-order";
import { firstPageCount, readAllRows } from "@/lib/pagination";
import { readPublishedRows, readStudioListings, STUDIO_PROPERTY_FIELDS, STUDIO_REFRESH_AGE_MS, type StudioListings } from "@/lib/studio-catalogue";
import { readBrowserFavourites,claimBrowserFavourites,acknowledgeBrowserFavourites,releaseBrowserFavouriteClaim } from "@/lib/favourites";
import { isPublicRental } from "@/lib/rentals";
import { HOME_PORTAL_ORIGINS } from "@/lib/site-origin";
import { useStaffAvatarUrl } from "@/lib/staff-avatar-url";
import type { StaffRole,StaffProfile } from "@/lib/staff";

// Moving between pages reuses listings downloaded this recently instead of fetching them again.
const LISTING_REUSE_MS = 5 * 60_000;
type HeldListings = { content: Content; path: string; readAt: number };
function reusableListings(held: HeldListings | null, path?: string) {
  return held && isListingPage(path) && Date.now() - held.readAt < LISTING_REUSE_MS ? held : null;
}

type Update<T> = T | ((previous: T) => T);
type SiteContext = {
  publicOrigin: string; publicPath?: string;
  portalOrigins: typeof HOME_PORTAL_ORIGINS;
  content: Content; setContent: (content: Update<Content>) => void;
  setPropertyOrder: (scope: PropertyOrderScope, ids: string[]) => void;
  language: Language; setLanguage: (l: Language) => void; t: (en: string, vi: string) => string;
  currency: PriceCurrency; setCurrency: (currency: PriceCurrency) => void; exchangeRate: ExchangeRate | null;
  saved: string[]; toggleSaved: (id: string) => Promise<boolean | null>;
  savedReady: boolean; savedError: string; pendingSaved: string[];
  importSaved: () => Promise<number>; retrySavedHomes: () => void;
  compare: string[]; toggleCompare: (id: string) => void;
  configured: boolean; seedPreview: boolean; backendError: boolean; client: SupabaseClient | null; publicClient:SupabaseClient|null; ready: boolean;
  user: User | null; editor: boolean; staffRole: StaffRole | null; demo: boolean; enterDemo: () => void; exitDemo: () => void;
  staffProfile:StaffProfile|null;staffPhoto:string;refreshStaffProfile:()=>Promise<void>;
  staffPasswordReminderPending:boolean; staffPasswordReminderAvailable:boolean; showStaffPasswordReminder:boolean;
  confirmStaffPasswordChange:(id:string)=>void;
  confirmStaffPhoto:(id:string,path:string|null)=>void;
  passwordLink:PasswordLink|null;
  passwordLinkIssue:EmailLinkIssue|null;
  emailVerification:{type:PasswordLink["type"];busy:boolean;failed:boolean}|null;
  verifyEmailLink:()=>Promise<void>;
  sessionPhase: SessionPhase; sessionResolved: boolean; reconnect: () => Promise<void>;
  sessionExpired: boolean; staffAccessRevoked: boolean;
  signOuts: number;
  revalidateSession: () => Promise<void>; signOutSession: () => Promise<void>;
  editorTask: <T>(operation: (db: SupabaseClient, signal: AbortSignal) => PromiseLike<T>, timeoutMs?: number | null) => Promise<T>;
  accountTask: <T>(operation: (db: SupabaseClient, signal: AbortSignal, userId: string) => PromiseLike<T>) => Promise<T>;
  studioDataReady: boolean; enquiries: Enquiry[]; setEnquiries: (list: Update<Enquiry[]>) => void; refresh: () => Promise<void>; refreshEnquiryInbox: () => Promise<Enquiry[]>;
  notice: (message: string, tone?: ToastTone, action?: {label:string;run:()=>void}) => void;
};
const Context = createContext<SiteContext | null>(null);
export function SiteProvider({ children, initial, initialLanguage = "en", initialCurrency = "USD" }: { children: ReactNode; initialLanguage?: Language; initialCurrency?: PriceCurrency; initial: { content: Content; configured: boolean; error: boolean; exchangeRate?: ExchangeRate | null; publicOrigin?: string; publicPath?: string; portalOrigins?: typeof HOME_PORTAL_ORIGINS | null; contentPath?: string; seedPreview?: boolean; backend?: PublicBackend } }) {
  const pathname=usePathname(),router=useRouter(),routerRef=useRef(router);
  const studioRoute = pathname?.replace(/\/+$/, "") === "/admin";
  useEffect(()=>{routerRef.current=router;},[router]);
  const [passwordLink,setPasswordLink]=useState<PasswordLink|null>(null);
  const [staffProfile,setStaffProfile]=useState<StaffProfile|null>(null);
  const [profileResolvedFor,setProfileResolvedFor]=useState<string|null>(null);
  const [passwordChangedFor,setPasswordChangedFor]=useState<string|null>(null);
  const [passwordLinkIssue,setPasswordLinkIssue]=useState<EmailLinkIssue|null>(null);
  const [emailVerification,setEmailVerification]=useState<{type:PasswordLink["type"];busy:boolean;failed:boolean}|null>(null);
  const pendingEmail=useRef<EmailTokenLink|null>(null),verificationFlight=useRef(false);
  const [publicContent, updateContent] = useState(initial.content);
  const [studioContent, updateStudioContent] = useState<Content | null>(null);
  // Card orders that staff saved or loaded from the database in this visit. A page can come from an older copy.
  const [savedOrders, setSavedOrders] = useState<PropertyOrders>({});
  const setPropertyOrder = useCallback((scope: PropertyOrderScope, ids: string[]) => setSavedOrders(previous => ({ ...previous, [scope]: ids })), []);
  const orderedContent = useMemo(() => Object.keys(savedOrders).length
    ? { ...publicContent, propertyOrders: { ...publicContent.propertyOrders, ...savedOrders } } : publicContent, [publicContent, savedOrders]);
  const [backendError, setBackendError] = useState(initial.error);
  const [contentRecovering, setContentRecovering] = useState(false);
  const [language, updateLanguage] = useState<Language>(initialLanguage);
  const [currency, updateCurrency] = useState<PriceCurrency>(initialCurrency);
  const [exchangeRate, updateExchangeRate] = useState<ExchangeRate | null>(initial.exchangeRate ?? null);
  const setCurrency = useCallback((value: PriceCurrency) => { updateCurrency(value); persistCurrency(value); }, []);
  useLayoutEffect(() => {
    let selected = initialCurrency;
    try { const stored = localStorage.getItem(CURRENCY_COOKIE); if (stored === "USD" || stored === "VND") selected = stored; } catch { /* Optional storage. */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    updateCurrency(selected); persistCurrency(selected);
  }, [initialCurrency]);
  useEffect(() => {
    let active = true, running = false, checkedAt = usableExchangeRate(initial.exchangeRate) ? Date.now() : 0;
    const controller = new AbortController();
    const refreshRate = async () => {
      // A tab in the background catches up when someone returns to it.
      if (running || !navigator.onLine || document.hidden) return;
      running = true; checkedAt = Date.now();
      try {
        const response = await fetchWithDeadline("/api/exchange-rate", { signal: controller.signal, credentials: "omit" }, 8000);
        if (response.ok) {
          const { rate } = await response.json() as { rate?: ExchangeRate };
          if (active && usableExchangeRate(rate)) updateExchangeRate(current => !current || Date.parse(rate.updatedAt) >= Date.parse(current.updatedAt) ? rate : current);
        }
      } catch { /* Entered prices remain available when conversions cannot refresh. */ }
      finally { running = false; if (active) updateExchangeRate(current => usableExchangeRate(current) ? current : null); }
    };
    if (!usableExchangeRate(initial.exchangeRate)) void refreshRate();
    const timer = setInterval(() => void refreshRate(), 300000);
    const returned = () => { if (Date.now() - checkedAt >= 300000) void refreshRate(); };
    window.addEventListener("online", refreshRate);
    document.addEventListener("visibilitychange", returned);
    return () => { active = false; controller.abort(); clearInterval(timer); window.removeEventListener("online", refreshRate); document.removeEventListener("visibilitychange", returned); };
  }, [initial.exchangeRate]);
  useLayoutEffect(() => {
    // The dev server changes the address bar after this effect, so read the path of the page that is shown.
    const selected = localizedRoute(pathname ?? window.location.pathname)?.language ?? readLanguagePreference() ?? initialLanguage;
    // Legacy browser-only preferences must settle before paint during hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    updateLanguage(selected);
    document.documentElement.lang = selected;
    if(document.documentElement?.dataset)delete document.documentElement.dataset.languagePending;
  }, [initialLanguage, pathname]);
  const [saved, setSaved] = useState<string[]>([]);
  const [savedAccount, setSavedAccount] = useState<string | null>(null);
  const [savedError, setSavedError] = useState("");
  const [savedRetry, setSavedRetry] = useState(0);
  const retrySavedHomes = useCallback(() => { setSavedError(""); setSavedRetry(attempt => attempt + 1); }, []);
  const [pendingSaved, setPendingSaved] = useState<string[]>([]);
  const savedFlight = useRef(new Set<string>());
  const savedVersion = useRef(0);
  const guestImportAttempts=useRef(new Set<string>()),guestImportFlights=useRef(new Map<string,Promise<number>>());
  const [guestImportError,setGuestImportError]=useState(false);
  const [compare, setCompare] = useState<string[]>([]);
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [publicClient,setPublicClient]=useState<SupabaseClient|null>(null);
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [editor, setEditor] = useState(false);
  const [staffRole, setStaffRole] = useState<StaffRole | null>(null);
  const [sessionPhase, setSessionPhase] = useState<SessionPhase>("checking");
  const [sessionResolved, setSessionResolved] = useState(!initial.configured);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [staffAccessRevoked, setStaffAccessRevoked] = useState(false);
  // Counts chosen sign-outs, so private drafts can outlive only an unexpected one.
  const [signOuts, setSignOuts] = useState(0);
  const [demo, setDemo] = useState(false);
  const content = studioRoute && editor && !demo && studioContent ? studioContent : orderedContent;
  const [studioDataReady, setStudioDataReady] = useState(false);
  const [enquiries, updateEnquiries] = useState<Enquiry[]>([]);
  const [toasts, setToasts] = useState<{ id: number; message: string; tone: ToastTone; action?:{label:string;run:()=>void} }[]>([]);
  const toastSerial = useRef(0);
  const notice = useCallback((message: string, tone: ToastTone = "success", action?: {label:string;run:()=>void}) => {
    const id = ++toastSerial.current;
    setToasts(current => !action&&current.some(toast => !toast.action&&toast.message === message && toast.tone === tone)
      ? current : [...current.slice(-2), { id, message, tone, action }]);
  }, []);
  const clientRef = useRef<SupabaseClient | null>(null);
  const sessionRef = useRef<SessionRecovery | null>(null);
  const snapshotRef = useRef<SessionState>({ user: null, editor: false, role: null, resolved: false, phase: "checking", generation: 0, expired: false, staffRevoked: false });
  const initialRef = useRef(initial.content);
  useEffect(() => { initialRef.current = initial.content; }, [initial.content]);
  const version = useRef(0);
  const publicVersion = useRef(0);
  const connectRef = useRef<() => Promise<void>>(async () => {});
  const studioRouteRef = useRef(studioRoute);
  const refreshedAt = useRef<number | null>(null);
  const studioListings = useRef<StudioListings | null>(null);
  const leftStudio = useRef(false);
  const refreshFlight = useRef<{ generation: number; promise: Promise<void>; controller: AbortController } | null>(null);
  const profileFlight = useRef<{ recovery: SessionRecovery; generation: number; promise: Promise<void> } | null>(null);
  const clearStudio = useCallback(() => {
    refreshFlight.current?.controller.abort();
    refreshFlight.current = null;
    refreshedAt.current = null;
    studioListings.current = null;
    updateStudioContent(null);
    updateEnquiries([]);
    setStudioDataReady(false);
    // Pages after Studio are read from the database, with the order it has then.
    setSavedOrders({});
  }, []);
  useLayoutEffect(() => {
    if (studioRouteRef.current === studioRoute) return;
    studioRouteRef.current = studioRoute;
    if (!studioRoute) { leftStudio.current = true; clearStudio(); }
  }, [studioRoute, clearStudio]);
  const publicClientRef = useRef<SupabaseClient | null>(null);
  const publicPathRef = useRef(initial.contentPath), backendRef = useRef(initial.backend);
  const publicContentNeeded = useRef(initial.error);
  const publicContentEpoch = useRef(0);
  const publicContentFlight = useRef<{ promise: Promise<void>; controller: AbortController } | null>(null);
  const heldListings = useRef<HeldListings | null>(null);
  useEffect(() => {
    if (initial.configured && !initial.error && isListingPage(initial.contentPath)) heldListings.current = { content: initial.content, path: initial.contentPath, readAt: Date.now() };
  }, [initial.content, initial.configured, initial.error, initial.contentPath]);
  const activeUserId = user?.id;
  const ownStaffProfile = editor && staffProfile?.user_id === activeUserId ? staffProfile : null;
  const staffPhoto = useStaffAvatarUrl(client, activeUserId, ownStaffProfile?.avatar_path, ownStaffProfile?.avatar_bucket);

  const createdAt = studioRoute && sessionPhase === "ready" && editor ? user?.created_at : undefined;
  const withinReminderWindow = useSyncExternalStore(useCallback(notify=>{
    const remaining = staffPasswordReminderRemaining(createdAt);
    if (!remaining) return ()=>{};
    const timer = setTimeout(notify, remaining);
    return ()=>clearTimeout(timer);
  },[createdAt]),useCallback(()=>staffPasswordReminderRemaining(createdAt)>0,[createdAt]),()=>false);
  const staffPasswordReminderPending = withinReminderWindow && !!activeUserId &&
    profileResolvedFor !== activeUserId && staffProfile?.user_id !== activeUserId && passwordChangedFor !== activeUserId;
  const staffPasswordReminderAvailable = withinReminderWindow && !!activeUserId &&
    staffProfile?.user_id === activeUserId && passwordChangedFor !== activeUserId;
  const showStaffPasswordReminder = staffPasswordReminderAvailable && !!staffProfile?.password_change_reminder;
  const confirmStaffPasswordChange=useCallback((id:string)=>{
    if(snapshotRef.current.user?.id===id){
      setPasswordChangedFor(id);
      try{window.sessionStorage.removeItem(staffPasswordReminderDismissalKey(id));}catch{}
    }
  },[]);
  const staffPhotoRevision=useRef(0);
  const confirmStaffPhoto=useCallback((id:string,path:string|null)=>{
    const state=sessionRef.current?.state;
    if(!studioRouteRef.current||!state?.editor||state.user?.id!==id)return;
    staffPhotoRevision.current++;
    profileFlight.current=null;
    setStaffProfile(previous=>previous?.user_id===id
      ? {...previous,avatar_path:path||"",avatar_bucket:path?"gary-home-profile-photos":null}
      : previous);
  },[]);
  const refreshStaffProfile=useCallback(async()=>{
    const db=clientRef.current,recovery=sessionRef.current,state=recovery?.state;
    if(!db||!recovery||!state?.editor||!state.user)return;
    const id=state.user.id,generation=state.generation,revision=staffPhotoRevision.current;
    if(profileFlight.current?.recovery===recovery&&profileFlight.current.generation===generation)return profileFlight.current.promise;
    const isCurrent=()=>sessionRef.current===recovery&&recovery.state.editor&&recovery.state.user?.id===id&&recovery.state.generation===generation&&staffPhotoRevision.current===revision;
    const promise=(async()=>{
      const {data,error}=await request(signal=>db.rpc("get_staff_profile").abortSignal(signal));
      if(!isCurrent())return;
      if(!error||error.code==="42501")setStaffProfile(data?.user_id===id?data as StaffProfile:null);
      if(error)throw error;
    })();
    profileFlight.current={recovery,generation,promise};
    try{await promise;}finally{
      if(profileFlight.current?.promise===promise)profileFlight.current=null;
      if(isCurrent())setProfileResolvedFor(id);
    }
  },[]);

  const verifyEmailLink=useCallback(async()=>{
    const input=pendingEmail.current,db=clientRef.current;
    if(!input||!db||verificationFlight.current)return;
    verificationFlight.current=true;setEmailVerification({type:input.type,busy:true,failed:false});
    try{
      const {data,error}=await request(()=>db.auth.verifyOtp({type:input.type,token_hash:input.tokenHash}));
      if(error)throw error;
      const verified=data.session;
      if(!verified||!data.user||verified.user.id!==data.user.id)throw {code:"otp_expired"};
      const current=await request(()=>db.auth.getSession());
      if(current.error||current.data.session?.user.id!==verified.user.id||snapshotRef.current.user?.id!==verified.user.id)throw {code:"identity_changed"};
      if(clientRef.current!==db||pendingEmail.current!==input)return;
      pendingEmail.current=null;setPasswordLink({type:input.type,userId:verified.user.id});setPasswordLinkIssue(null);setEmailVerification(null);
      const path=input.type==="invite"?"/auth/invite":"/auth/reset";
      if(window.location.pathname!==path)routerRef.current.replace(path);
    }catch(error){
      if(clientRef.current!==db||pendingEmail.current!==input)return;
      const code=(error as {code?:string})?.code;
      if(["otp_expired","access_denied","validation_failed","identity_changed"].includes(code||"")){
        pendingEmail.current=null;setEmailVerification(null);setPasswordLink(null);setPasswordLinkIssue(code==="otp_expired"?"expired":"invalid");
      }else setEmailVerification({type:input.type,busy:false,failed:true});
    }finally{verificationFlight.current=false;}
  },[]);

  const recoverPublicContent = useCallback(async () => {
    const db = publicClientRef.current;
    if (!publicContentNeeded.current || !db || !navigator.onLine) return;
    if (publicContentFlight.current) return publicContentFlight.current.promise;
    const epoch = publicContentEpoch.current, startedVersion = publicVersion.current;
    const controller = new AbortController();
    setContentRecovering(true);
    const promise = (async () => {
      try {
        const path = publicPathRef.current, held = reusableListings(heldListings.current, path);
        // The shared copy can be a few minutes old. Someone who edited in Studio during this visit
        // reads Supabase directly, and so does everyone while the site cannot answer.
        const shared = held || !path || leftStudio.current ? null : await readSharedContent(path, controller.signal).catch(() => null);
        controller.signal.throwIfAborted();
        const live = held && path ? await completeListingPage(db, held, path, controller.signal)
          : shared ?? await readPublishedContent(db, controller.signal, path, { cards: true });
        if (epoch !== publicContentEpoch.current || controller.signal.aborted || !publicContentNeeded.current || startedVersion !== publicVersion.current) return;
        if (isListingPage(path)) heldListings.current = { content: live, path, readAt: held?.readAt ?? Date.now() };
        initialRef.current = live;
        publicContentNeeded.current = false;
        setBackendError(false);
        updateContent(live);
      } catch {
        // Keep the warning truthful and let Retry/online/focus recover it later.
        if (epoch === publicContentEpoch.current && !controller.signal.aborted) setBackendError(true);
      }
    })();
    publicContentFlight.current = { promise, controller };
    try { await promise; } finally {
      if (publicContentFlight.current?.promise === promise) {
        publicContentFlight.current = null;
        if (epoch === publicContentEpoch.current) setContentRecovering(false);
      }
    }
  }, []);

  useLayoutEffect(() => {
    if (!pathname || !initial.configured || !initial.contentPath) return;
    const path = publicContentPath(pathname);
    if (path === publicPathRef.current) return;
    publicPathRef.current = path;
    publicContentEpoch.current++;
    publicContentFlight.current?.controller.abort();
    publicContentFlight.current = null;
    publicContentNeeded.current = true;
    // Staff expect their edits on the next public page, so listings read before Studio are not reused.
    if (studioRoute) heldListings.current = null;
    const held = reusableListings(heldListings.current, path);
    if (held) {
      initialRef.current = held.content;
      // Restore the list before paint. Returning from a home must not flash that home's short list.
      updateContent(held.content);
      if (coversListingPage(held.path, path)) {
        publicContentNeeded.current = false;
        setBackendError(false);
        setContentRecovering(false);
        return;
      }
    }
    void recoverPublicContent();
  }, [pathname, studioRoute, initial.configured, initial.contentPath, recoverPublicContent]);

  const refresh = useCallback(async (background = false) => {
    const db = clientRef.current, state = sessionRef.current?.state;
    if (!studioRouteRef.current || !db || !state?.user || !state.editor) return;
    const generation = state.generation, startedVersion = version.current;
    if (refreshFlight.current?.generation === generation) return refreshFlight.current.promise;
    if (background && refreshedAt.current !== null && Date.now() - refreshedAt.current < STUDIO_REFRESH_AGE_MS) return;
    const controller = new AbortController();
    const heldRows = studioListings.current;
    const promise = (async () => {
      const [listings, n, s, a, act, e, orders, articles] = await request(deadline => {
        const signal = AbortSignal.any([deadline, controller.signal]);
        return Promise.all([
        readStudioListings(db,STUDIO_PROPERTY_FIELDS,heldRows??readPublishedRows(signal),signal),
        readAllRows((from,to)=>db.from("neighbourhoods").select("*",firstPageCount(from)).order("sort_order").order("slug").range(from,to).abortSignal(signal)),
        db.from("site_settings").select("*").eq("id", "main").abortSignal(signal).single(),
        readAllRows((from,to)=>db.from("listing_authors").select("*",firstPageCount(from)).order("sort_order").order("id").range(from,to).abortSignal(signal)),
        readAllRows((from,to)=>db.from("site_activities").select("*",firstPageCount(from)).order("sort_order").order("id").range(from,to).abortSignal(signal)),
        loadStudioEnquiries(db,signal),
        readAllRows((from,to)=>db.from("property_display_orders").select("scope,property_ids",firstPageCount(from)).order("scope").range(from,to).abortSignal(signal)),
        readAllRows((from,to)=>db.from("editorial_articles").select("*",firstPageCount(from)).order("updated_at",{ascending:false}).order("id").range(from,to).abortSignal(signal)),
        ]);
      // The first load can wait for the site's own file before it needs the usual time for Supabase.
      }, heldRows ? 20000 : 30000);
      const current = sessionRef.current?.state;
      if (controller.signal.aborted || !studioRouteRef.current || current?.generation !== generation || !current.editor || current.user?.id !== state.user?.id) return;
      studioListings.current = listings;
      if (s.error) throw new Error("Couldn’t load CMS data. Check your connection and editor permissions.");
      // A slow background read must not overwrite a save that completed meanwhile.
      if (startedVersion !== version.current) return;
      updateStudioContent(contentAssets({ editorial:articles, properties: [...listings.values()], neighbourhoods: n, settings: s.data, authors:a,activities:act,propertyOrders:propertyOrders(orders) } as Content));
      setBackendError(false);
      updateEnquiries(e);
      setStudioDataReady(true);
      refreshedAt.current = Date.now();
    })();
    refreshFlight.current = { generation, promise, controller };
    try { await promise; } finally { if (refreshFlight.current?.promise === promise) refreshFlight.current = null; }
  }, []);

  const reconnect = useCallback(async (background = false) => {
    if (!sessionRef.current) { await connectRef.current(); await recoverPublicContent(); return; }
    const publicRecovery = recoverPublicContent();
    if (await sessionRef.current.recover()) {
      const profileRecovery = refreshStaffProfile().catch(()=>{});
      if (studioRouteRef.current) {
        try { await refresh(background); } catch (error) {
          if(studioRouteRef.current)notice(error instanceof Error ? error.message : "Couldn’t load CMS data. Check your connection and editor permissions.", "error");
        }
      }
      await profileRecovery;
    }
    await publicRecovery;
  }, [refresh, recoverPublicContent, refreshStaffProfile, notice]);

  const revalidateSession = useCallback(async () => {
    if (sessionRef.current) await sessionRef.current.recover();
    else await connectRef.current();
  }, []);

  const signOutSession = useCallback(async () => {
    const db = clientRef.current, recovery = sessionRef.current;
    if (!db || !recovery?.state.user) return;
    const { generation, user: leaving } = recovery.state;
    const { error } = await request(() => db.auth.signOut({ scope: "local" }));
    if (error) throw error;
    forgetAvailability(leaving.id);
    setSignOuts(count => count + 1);
    // SDK notifications normally arrive before completion. Also clear the
    // confirmed session here if the callback was missed.
    if (sessionRef.current === recovery && recovery.state.generation === generation) recovery.observe(null);
  }, []);

  const editorTask = useCallback(async <T,>(operation: (db: SupabaseClient, signal: AbortSignal) => PromiseLike<T>, timeoutMs: number | null = 20000): Promise<T> => {
    const expectedGeneration = snapshotRef.current.generation;
    if (!activeUserId || snapshotRef.current.user?.id !== activeUserId) throw new Error("Your account changed. Sign in again before continuing.");
    if (!sessionRef.current) await connectRef.current();
    const recovery = sessionRef.current, db = clientRef.current;
    if (!recovery || !db || !await recovery.recover("recent")) throw new Error("Reconnect and verify your editor access before saving. Your edits are still here.");
    const { generation, user } = recovery.state;
    if (generation !== expectedGeneration || user?.id !== activeUserId) throw new Error("Your account changed during this request. Check the current data before continuing.");
    // Resumable media owns its inactivity watchdog; JSON requests keep a total deadline.
    const result = timeoutMs === null ? await operation(db, new AbortController().signal) : await request(signal => operation(db, signal), timeoutMs);
    if (recovery.state.generation !== generation || recovery.state.user?.id !== user?.id || !recovery.state.editor) {
      throw new Error("Your account changed during this request. Check the current data before continuing.");
    }
    return result;
  }, [activeUserId]);

  const refreshEnquiryInbox = useCallback(async () => {
    const state= sessionRef.current?.state;
    if (!studioRouteRef.current || !state?.editor || !state.user) return [];
    const generation=state.generation, startedVersion=version.current;
    const rows=await editorTask((db,signal)=>loadStudioEnquiries(db,signal));
    const current=sessionRef.current?.state;
    if (!studioRouteRef.current || !current?.editor || current.generation!==generation || version.current!==startedVersion) return [];
    updateEnquiries(rows);
    return rows;
  }, [editorTask]);

  const accountTask = useCallback(async <T,>(operation: (db: SupabaseClient, signal: AbortSignal, userId: string) => PromiseLike<T>): Promise<T> => {
    const expectedGeneration = snapshotRef.current.generation;
    if (!activeUserId || snapshotRef.current.user?.id !== activeUserId) throw new Error("Your account changed. Sign in again before continuing.");
    if (!sessionRef.current) await connectRef.current();
    const recovery = sessionRef.current, db = clientRef.current;
    if (!recovery || !db) throw new Error("Reconnect before continuing.");
    await recovery.recover("recent");
    const { generation, user, phase } = recovery.state;
    if (generation !== expectedGeneration || user?.id !== activeUserId) throw new Error("Your account changed during this request. Check the current data before continuing.");
    if (!user || phase !== "ready") throw new Error("Reconnect and sign in before continuing.");
    const result = await request(signal => operation(db, signal, user.id));
    if (recovery.state.generation !== generation || recovery.state.user?.id !== user.id) {
      throw new Error("Your account changed during this request. Check the current data before continuing.");
    }
    return result;
  }, [activeUserId]);

  useEffect(() => {
    let active = true, unsubscribe: (() => void) | undefined;
    const contentEpoch = publicContentEpoch.current;
    let connecting: Promise<void> | null = null;
    queueMicrotask(() => {
    if (!active) return;
    try {
      setSaved(readBrowserFavourites(localStorage));
      if (!initial.configured && !initial.error && initial.seedPreview !== false) {
        updateEnquiries(JSON.parse(localStorage.getItem("gary-preview-enquiries") || "[]"));
        if (localStorage.getItem("gary-preview-enabled") === "true") {
          const stored = localStorage.getItem("gary-preview-content"); if (stored) updateContent(JSON.parse(stored));
          setDemo(true);
        }
      }
    } catch { /* Optional browser storage. */ }
    });
    const connect = (): Promise<void> => {
      if (connecting) return connecting;
      const task = (async () => {
        try {
          if (!navigator.onLine) { setSessionPhase("offline"); return; }
          // Capture the intended identity before the SDK consumes the URL.
          let pendingLink=passwordLinkEvidence(window.location.hash||"");
          if(pendingLink)setPasswordLink(pendingLink);
          setPasswordLinkIssue(emailLinkIssue(window.location.hash||"",window.location.search));
          const token=emailTokenLink(window.location.hash||"",window.location.search);
          if(token){
            pendingEmail.current=token;setEmailVerification({type:token.type,busy:false,failed:false});
            // Keep one-time credentials in memory, out of navigation/referrers.
            const clean=new URL(window.location.href);
            for(const params of [clean.searchParams,new URLSearchParams(clean.hash.slice(1))]){
              if(!params.has("token_hash"))continue;params.delete("token_hash");params.delete("type");
              if(params!==clean.searchParams)clean.hash=params.toString();
            }
            window.history?.replaceState(window.history.state,"",clean.pathname+clean.search+clean.hash);
            const path=token.type==="invite"?"/auth/invite":"/auth/reset";
            if(window.location.pathname!==path)routerRef.current.replace(path);
          }
          setSessionPhase("checking");
          // The page brings these settings. A later reconnection asks again, because a tab can stay open for days.
          let config = backendRef.current; backendRef.current = undefined;
          if (!config) {
            const response = await fetchWithDeadline("/api/config", { credentials: "omit" }, 10000);
            if (!response.ok) throw new Error("Configuration unavailable");
            config = await response.json() as PublicBackend;
            if (!active) return;
          }
          if (!config.configured) { setSessionResolved(true); setSessionPhase("ready"); return; }
          const publicDb=publicBrowserClient(config.url,config.publishableKey);publicClientRef.current=publicDb;setPublicClient(publicDb);
          if (publicContentNeeded.current) {
            void recoverPublicContent();
          }
          const db = await browserClient(config.url, config.publishableKey, config.listingPhotoStorage);
          if (!active) return;
          clientRef.current = db; setClient(db);
          const recovery = new SessionRecovery({
            getSession: () => db.auth.getSession(),
            getRole: async (id, signal) => {
              const { data, error } = await db.from("team_members").select("role").eq("user_id", id).abortSignal(signal).maybeSingle();
              if (error) throw error;
              return data?.role ?? null;
            },
            online: () => navigator.onLine,
            onChange: next => {
              if (!active) return;
              const previous = snapshotRef.current; snapshotRef.current = next;
              setUser(next.user); setEditor(next.editor); setStaffRole(next.role); setSessionPhase(next.phase); setSessionResolved(next.resolved);
              setSessionExpired(next.expired); setStaffAccessRevoked(next.staffRevoked);
              if (previous.user?.id !== next.user?.id) {
                setStaffProfile(null);setProfileResolvedFor(null);setPasswordChangedFor(null);savedVersion.current++; setSavedAccount(null); setSavedError(""); setGuestImportError(false); setPendingSaved([]);
                if (next.user) setSaved([]);
                else { try { setSaved(readBrowserFavourites(localStorage)); } catch { setSaved([]); } }
              }
              if (next.phase !== "checking" && next.phase !== "recovering") setReady(true);
              if (previous.user && (next.user?.id !== previous.user.id || previous.editor && !next.editor && next.phase === "ready")) {
                if(!next.editor)setStaffProfile(null);version.current++; clearStudio();
                if(next.user?.id!==previous.user.id)setPasswordLink(null);
              }
            },
          });
          sessionRef.current = recovery;
          // Subscribe before the first read. Keep this callback synchronous.
          let latestAuthUser:string|null=null;
          const { data } = db.auth.onAuthStateChange((event, session) => {
            latestAuthUser=session?.user.id||null;
            // The explicit read handles startup errors as well as a missing session.
            if (event !== "INITIAL_SESSION") recovery.observe(session, event);
            const fromHash=pendingLink&&pendingLink.userId===latestAuthUser?pendingLink:null;
            if(fromHash)pendingLink=null;
            const link:PasswordLink|null=event==="PASSWORD_RECOVERY"&&session?{type:"recovery",userId:session.user.id}:fromHash;
            if(link){
              setPasswordLink(link);
              const path=link.type==="invite"?"/auth/invite":"/auth/reset";
              // A provider fallback to the site root must still reach the form.
              queueMicrotask(()=>{if(active&&latestAuthUser===link.userId&&window.location.pathname!==path)routerRef.current.replace(path);});
            }
          });
          const stopWatching = watchHomeSessionStorage(config.url, () => void recovery.recover("storage-change"));
          unsubscribe = () => { stopWatching(); data.subscription.unsubscribe(); };
          await recovery.recover();
        } catch { if (active) setSessionPhase(navigator.onLine ? "error" : "offline"); }
        finally { if (active) setReady(true); }
      })();
      connecting = task;
      void task.finally(() => { if (connecting === task) connecting = null; });
      return task;
    };
    connectRef.current = connect;
    const offline = () => { if (sessionRef.current) sessionRef.current.offline(); else setSessionPhase("offline"); };
    const removeRecoveryEvents = installRecoveryEvents(() => reconnect(true), offline);
    void connect();
    return () => {
      active = false; unsubscribe?.(); sessionRef.current?.stop(); sessionRef.current = null; clientRef.current = null;
      publicContentEpoch.current = contentEpoch + 1; publicContentFlight.current?.controller.abort(); publicContentFlight.current = null; publicClientRef.current = null;
      removeRecoveryEvents();
    };
  }, [initial.configured, initial.error, initial.seedPreview, reconnect, recoverPublicContent, clearStudio]);

  useEffect(() => {
    if (!client || !activeUserId || sessionPhase !== "ready") return;
    let active = true;
    const identity = activeUserId, generation = snapshotRef.current.generation, startedVersion = savedVersion.current;
    void request(signal => readAllRows<{property_id:string}>((from,to)=>client.from("saved_homes").select("property_id",firstPageCount(from)).eq("user_id", identity).order("property_id").range(from,to).abortSignal(signal)))
      .then(data => {
        if (!active || snapshotRef.current.generation !== generation || startedVersion !== savedVersion.current) return;
        setSaved((data ?? []).map(row => row.property_id as string)); setSavedAccount(identity); setSavedError("");
      }).catch(error => { if (active) setSavedError(customerError(error, language)); });
    return () => { active = false; };
    // Language changes must not refetch private data or overwrite pending saves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, activeUserId, sessionPhase, savedRetry]);

  useEffect(() => {
    const syncLanguage = () => {
      const selected = localizedRoute(window.location.pathname)?.language ?? readLanguagePreference();
      if (selected) updateLanguage(selected);
    };
    const syncStorage = (event: StorageEvent) => {
      if (event.key === LANGUAGE_COOKIE) updateLanguage(localizedRoute(window.location.pathname)?.language ?? readLanguagePreference() ?? languageValue(event.newValue));
      if (event.key === CURRENCY_COOKIE) {
        const selected = currencyValue(event.newValue);
        updateCurrency(selected);
        persistCurrency(selected);
      }
    };
    window.addEventListener("storage", syncStorage);
    window.addEventListener("focus", syncLanguage);
    window.addEventListener("pageshow", syncLanguage);
    return () => {
      window.removeEventListener("storage", syncStorage);
      window.removeEventListener("focus", syncLanguage);
      window.removeEventListener("pageshow", syncLanguage);
    };
  }, []);
  useLayoutEffect(() => { document.documentElement.lang = language; }, [language]);
  const setContent = useCallback((next: Update<Content>) => {
    if (studioRouteRef.current && !demo && snapshotRef.current.editor) {
      version.current++;
      updateStudioContent(previous => typeof next === "function" ? next(previous ?? initialRef.current) : next);
      return;
    }
    publicVersion.current++;
    updateContent(previous => {
      const value = typeof next === "function" ? next(previous) : next;
      if (demo) { try { localStorage.setItem("gary-preview-content", JSON.stringify(value)); } catch { notice("Browser storage is full. Changes are only kept for this session.", "warning"); } }
      else initialRef.current={...value,editorial:(value.editorial||[]).filter(row=>row.status==="published"),properties:value.properties.filter(isPublicRental),authors:(value.authors||[]).filter(row=>row.published),activities:(value.activities||[]).filter(row=>row.published)};
      return value;
    });
  }, [demo]);
  function setEnquiries(next: Update<Enquiry[]>) {
    version.current++;
    updateEnquiries(previous => {
      const value = typeof next === "function" ? next(previous) : next;
      if (!initial.configured) { try { localStorage.setItem("gary-preview-enquiries", JSON.stringify(value)); } catch { notice("Browser storage is unavailable.", "warning"); } }
      return value;
    });
  }
  async function toggleSaved(id: string): Promise<boolean | null> {
    if (!user) {
      return new Promise(resolve => {
        setSaved(previous => {
          const removing = previous.includes(id);
          const next = removing ? previous.filter(value => value !== id) : [...previous, id];
          try {
            localStorage.setItem("gary-saved", JSON.stringify(next));
            if (removing) releaseBrowserFavouriteClaim(localStorage, id);
            resolve(!removing);
          } catch {
            notice("Saved for this visit. Browser storage is unavailable.", "warning");
            resolve(null);
          }
          return next;
        });
      });
    }
    const identity = user.id, key = identity + ":" + id, remove = saved.includes(id);
    if (savedFlight.current.has(key)) return null;
    if (savedAccount !== identity) { notice(language === "vi" ? "Đang kết nối danh sách nhà đã lưu. Hãy kết nối lại và thử lại." : "Your saved homes are still connecting. Reconnect and try again.", "warning"); return null; }
    savedFlight.current.add(key); savedVersion.current++; setPendingSaved(previous => [...previous, id]);
    return accountTask((db, signal, userId) => remove
      ? db.from("saved_homes").delete().eq("user_id", userId).eq("property_id", id).select("property_id").abortSignal(signal)
      : db.from("saved_homes").upsert({ user_id: userId, property_id: id }, { onConflict: "user_id,property_id", ignoreDuplicates: true }).select("property_id").abortSignal(signal))
      .then(({ data, error }) => {
        if (error) throw error;
        if (snapshotRef.current.user?.id !== identity) return null;
        savedVersion.current++;
        setSaved(previous => remove ? previous.filter(value => value !== id) : previous.includes(id) ? previous : [...previous, id]);
        return data?.some(row => row.property_id === id) ? !remove : null;
      }).catch(error => {
        if (snapshotRef.current.user?.id === identity) notice(customerError(error, language), "error");
        return null;
      })
      .finally(() => { savedFlight.current.delete(key); if (snapshotRef.current.user?.id === identity) setPendingSaved(previous => previous.filter(value => value !== id)); });
  }
  async function importSaved():Promise<number> {
    if (!user || savedAccount !== user.id) throw new Error("Reconnect before continuing.");
    const identity=user.id,generation=snapshotRef.current.generation,key=identity+":"+generation;
    const running=guestImportFlights.current.get(key);if(running)return running;
    const task=(async()=>{
      const stored=readBrowserFavourites(localStorage),valid=new Set(content.properties.filter(isPublicRental).map(property=>property.id));
      const candidates=stored.filter(id=>valid.has(id)).slice(0,100);if(!candidates.length){setGuestImportError(false);return 0;}
      const ids=claimBrowserFavourites(localStorage,identity,candidates);if(!ids.length)return 0;
      const existing=new Set(saved),additions=ids.filter(id=>!existing.has(id));
      // Existing favourites may be removed while other guest homes import. Only
      // reserve actual additions; merging the whole captured list revives deletes.
      if(additions.some(id=>savedFlight.current.has(identity+":"+id)))throw new Error("Saved homes are updating. Retry Sync when they finish.");
      for(const id of additions)savedFlight.current.add(identity+":"+id);
      setPendingSaved(previous=>[...new Set([...previous,...additions])]);savedVersion.current++;
      try{
        if(additions.length){const {error}=await accountTask((db,signal,userId)=>db.from("saved_homes").upsert(additions.map(property_id=>({user_id:userId,property_id})),{onConflict:"user_id,property_id",ignoreDuplicates:true}).select("property_id").abortSignal(signal));if(error)throw error;}
        if(snapshotRef.current.user?.id!==identity||snapshotRef.current.generation!==generation)throw new Error("Your account changed during this request.");
        savedVersion.current++;setSaved(previous=>[...new Set([...previous,...additions])]);
        acknowledgeBrowserFavourites(localStorage,identity,ids);setGuestImportError(false);return additions.length;
      }finally{
        for(const id of additions)savedFlight.current.delete(identity+":"+id);
        if(snapshotRef.current.user?.id===identity&&snapshotRef.current.generation===generation)setPendingSaved(previous=>previous.filter(id=>!additions.includes(id)));
      }
    })();guestImportFlights.current.set(key,task);
    try{return await task;}finally{if(guestImportFlights.current.get(key)===task)guestImportFlights.current.delete(key);}
  }
  useEffect(()=>{
    if(!user||savedAccount!==user.id||sessionPhase!=="ready")return;
    const identity=user.id,generation=snapshotRef.current.generation,key=identity+":"+generation;
    if(guestImportAttempts.current.has(key))return;guestImportAttempts.current.add(key);
    void importSaved().catch(()=>{if(snapshotRef.current.user?.id===identity&&snapshotRef.current.generation===generation)setGuestImportError(true);});
    // Once per authenticated generation. Manual Sync remains available after a
    // failure; language changes and auth recovery never replay a pending write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[user?.id,savedAccount,sessionPhase]);
  function toggleCompare(id: string) { setCompare(previous => previous.includes(id) ? previous.filter(x => x !== id) : previous.length < 3 ? [...previous, id] : (notice(language === "en" ? "Compare up to 3 homes at a time." : "So sánh tối đa 3 căn hộ.", "warning"), previous)); }
  function enterDemo() { if (initial.seedPreview === false) return; setDemo(true); try { localStorage.setItem("gary-preview-enabled", "true"); } catch { /* optional */ } }
  function exitDemo() { setDemo(false); updateContent(initialRef.current); try { localStorage.removeItem("gary-preview-enabled"); } catch { /* optional */ } }
  useEffect(()=>{
    if(!client||!editor||!activeUserId)return;
    let active=true;
    void refreshStaffProfile().catch(()=>{});
    const changed=()=>{
      const state=snapshotRef.current,actor=state.user?.id,generation=state.generation;
      if(!active||!state.editor||actor!==activeUserId)return;
      staffPhotoRevision.current++;
      profileFlight.current=null;
      void refreshStaffProfile().catch(()=>{});
      if(!studioRouteRef.current)return;
      void request(async signal=>{
        return await readAllRows((from,to)=>client.from("listing_authors").select("*",firstPageCount(from))
          .order("sort_order").order("id").range(from,to).abortSignal(signal));
      }).then(data=>{
        if(!active||!studioRouteRef.current||!snapshotRef.current.editor||snapshotRef.current.user?.id!==actor||snapshotRef.current.generation!==generation)return;
        updateStudioContent(previous=>previous&&({...previous,authors:data}));
      }).catch(()=>{});
      window.dispatchEvent(new Event("gary-staff-directory-changed"));
    };
    window.addEventListener("gary-staff-profile-changed",changed);
    const profile = {schema:"public",table:"staff_profiles",filter:`user_id=eq.${activeUserId}`};
    const channel=typeof client.channel==="function"?client.channel(`gary-staff-portraits:${activeUserId}`)
      .on("postgres_changes",{event:"INSERT",...profile},changed)
      .on("postgres_changes",{event:"UPDATE",...profile},changed).subscribe():null;
    return()=>{active=false;window.removeEventListener("gary-staff-profile-changed",changed);if(channel)void client.removeChannel(channel);};
  },[client,editor,activeUserId,refreshStaffProfile]);

  const sessionMessage = sessionPhase === "offline" ? "You’re offline. Your edits are still here. Reconnect before saving." : "We couldn’t verify your connection. Your edits are still here.";
  function setLanguage(next: Language) {
    updateLanguage(next);
    persistLanguage(next);
    const { pathname, search, hash } = window.location;
    if (!isPublicPagePath(pathname)) return;
    const destination = localizedPath(pathname + (search || "") + (hash || ""), next);
    if (localizedRoute(pathname)?.path.match(/^\/homes\/[^/]+$/)) {
      // Both locale URLs render the same listing. Keep the live form and focus.
      window.history.replaceState(null, "", destination);
    } else {
      routerRef.current.push(destination, {scroll:false});
    }
  }

  return <Context.Provider value={{ publicOrigin: initial.publicOrigin || HOME_PORTAL_ORIGINS.public, portalOrigins: initial.portalOrigins ?? HOME_PORTAL_ORIGINS, publicPath: pathname && localizedRoute(pathname) ? pathname : initial.publicPath, content, setContent, setPropertyOrder, currency, setCurrency, exchangeRate, language, setLanguage, t: (en, vi) => language === "vi" ? vi : en, saved, toggleSaved, savedReady: !user || savedAccount === user.id, savedError:savedError||(guestImportError?(language==="vi"?"Chưa thể đồng bộ nhà yêu thích trên trình duyệt. Danh sách vẫn được giữ trên thiết bị; hãy thử Đồng bộ trong tài khoản.":"Browser favourites could not be synced. They remain on this device; retry Sync from your account."):""), pendingSaved, importSaved, retrySavedHomes, compare, toggleCompare, configured: initial.configured, seedPreview: initial.seedPreview !== false, backendError, client, publicClient, ready, user, editor, staffRole, staffProfile:ownStaffProfile,staffPhoto,refreshStaffProfile,confirmStaffPhoto,confirmStaffPasswordChange,staffPasswordReminderPending,staffPasswordReminderAvailable,showStaffPasswordReminder,passwordLink,passwordLinkIssue,emailVerification,verifyEmailLink, sessionPhase, sessionResolved, sessionExpired, signOuts, staffAccessRevoked, reconnect, revalidateSession, signOutSession, editorTask, accountTask, demo, enterDemo, exitDemo, studioDataReady:studioRoute&&studioDataReady, enquiries:studioRoute?enquiries:[], setEnquiries, refresh, refreshEnquiryInbox, notice }}>
    {initial.configured && sessionResolved && user && (sessionPhase === "offline" || sessionPhase === "error") &&
      <div className="session-banner" role="status">{studioText(sessionMessage, language)} <button type="button" onClick={() => void reconnect()}>{studioText("Reconnect", language)}</button></div>}
    {demo && <div className="preview-banner">{studioText("CMS preview · changes and enquiries stay in this browser", language)} <button onClick={exitDemo}>{studioText("Exit preview", language)}</button></div>}
    {backendError && <div className="service-banner" role="status">{initial.seedPreview === false ? studioText("Some site content is temporarily unavailable.", language) : studioText("We couldn’t refresh listings. Showing reference listings; please confirm prices and availability with the team.", language)} <button type="button" disabled={contentRecovering} onClick={() => void reconnect()}>{studioText(contentRecovering ? "Refreshing listings…" : "Retry", language)}</button></div>}
    <FormValidationMessages language={language}/>{children}
    <div className="action-toast-host" data-action-toast-host>
      {toasts.map(toast => <SwipeToast key={toast.id} tone={toast.tone} language={language} action={toast.action} closeButton={!toast.action}
        dismiss={() => setToasts(current => current.filter(item => item.id !== toast.id))}>
        {studioText(toast.message, language)}
      </SwipeToast>)}
    </div>
  </Context.Provider>;
}
export function useSite() { const context = useContext(Context); if (!context) throw new Error("SiteProvider is required"); return context; }
