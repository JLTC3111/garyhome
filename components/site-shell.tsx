"use client";
import dynamic from "next/dynamic";
import { ContentImage } from "./content-image";
import { useEffect, useRef, useState, type FocusEvent as ReactFocusEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import Link from "./localized-link";
import { usePathname } from "next/navigation";
import { unlocalizedPath } from "@/lib/localized-routes";
import { ArrowUpRight, Building2, ChevronDown, Info, Phone, MapPin } from "lucide-react";
import { useSite } from "./site-context";
import { CurrencyNotice } from "./currency-switcher";
import { SitePreferences } from "./site-preferences";
import { BackNavigation } from "./back-navigation";
import { FavouritesDropdown } from "./favourites-dropdown";
import { HeaderAccountMenu } from "./header-account-menu";
import { FloatingContact } from "./listing-author";
import { ServiceAppsMenu } from "./service-apps";
import { HOME_FESTIVE_LIGHTS_ENABLED } from "@/lib/home-festive-lights";
import { FESTIVE_PREPAINT, useFestiveMotion } from "./use-festive-motion";

const compactHeaderQuery = "(max-width: 1200px)";

const FeedbackWidget = dynamic(() => import("./feedback-widget").then(m => m.FeedbackWidget), { ssr: false });
// An empty space keeps the button's place, so the header band does not shift when it loads.
const MusicButton = dynamic(() => import("./music-button").then(m => m.MusicButton, () => () => null), { ssr: false, loading: () => <span className="music-button" style={{ visibility: "hidden" }}/> });
const GiftOffer = dynamic(() => import("./gift-offer").then(m => m.GiftOffer), { ssr: false });
const FernFrost = dynamic(() => import("./home-fern-canvas").then(m => m.HomeFernFrost), { ssr: false });

function HomeFernBand() {
  const { enabled } = useFestiveMotion();
  // Reserve the row before the client-only canvases load.
  return enabled ? <div className="home-fern-band" aria-hidden="true"><FernFrost/></div> : null;
}

// Visitors who switched Xmas off get neither the button nor its space.
function HeaderMusic() {
  const { enabled } = useFestiveMotion();
  return enabled ? <MusicButton/> : null;
}

// Hugeicons Menu02Icon, Stroke Rounded (MIT). See public/HUGEICONS-LICENSE.txt.
function Menu02Icon() {
  return <svg className="home-menu-icon" width="24" height="24" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 5L16 5"/>
    <path d="M4 12L20 12"/>
    <path d="M4 19L12 19"/>
  </svg>;
}

export function Brand({light=false,href="/",compact=false}:{light?:boolean;href?:string;compact?:boolean}){
  const {t,language}=useSite();
  const className=`brand rental-brand ${light?"brand-light":""}`;
  const label=t("Gary Home homepage","Trang chủ Gary Home");
  const logo=compact
    ? <ContentImage className="studio-brand-mark" src="/favicon.svg" alt="" width={36} height={36}/>
    : <><ContentImage src="/images/brand/gary-home-logo.png" alt="Gary Home" width={220} height={64} sizes="(max-width: 640px) 193px, 220px" loading="eager"/><small className="brand-tagline" lang={language}>{t("HANOI RENTALS","NHÀ CHO THUÊ HÀ NỘI")}</small></>;
  return href.startsWith("https://")?<a className={className} href={href} aria-label={label}>{logo}</a>:
    <Link className={className} href={href} aria-label={label}>{logo}</Link>;
}
export function Header(){
 const {t,content}=useSite(),pathname=usePathname(),path=unlocalizedPath(pathname);
 const [open,setOpen]=useState(false),[dropdown,setDropdown]=useState<"districts"|"about"|null>(null),[favouritesOpen,setFavouritesOpen]=useState(false),[preferencesOpen,setPreferencesOpen]=useState(false),[servicesOpen,setServicesOpen]=useState(false);
 const header=useRef<HTMLElement>(null),menu=useRef<HTMLButtonElement>(null),districtTrigger=useRef<HTMLButtonElement>(null),aboutTrigger=useRef<HTMLButtonElement>(null),aboutMenu=useRef<HTMLDivElement>(null);
 const close=()=>{setOpen(false);setDropdown(null);};
 useEffect(()=>{let current=true;queueMicrotask(()=>{if(current){setOpen(false);setDropdown(null);}});return()=>{current=false;};},[path]);
 useEffect(()=>{if(open)districtTrigger.current?.focus({preventScroll:true});},[open]);
 useEffect(()=>{if(!open&&!dropdown)return;
  const key=(event:KeyboardEvent)=>{
   if(event.key!=="Escape"||event.defaultPrevented)return;
   if(dropdown){
    setDropdown(null);
    (dropdown==="about"?aboutTrigger:districtTrigger).current?.focus({preventScroll:true});
   }else{
    setOpen(false);
    menu.current?.focus({preventScroll:true});
   }
  };
  const outside=(event:PointerEvent)=>{if(!header.current?.contains(event.target as Node)){setOpen(false);setDropdown(null);}};
  window.addEventListener("keydown",key);document.addEventListener("pointerdown",outside);return()=>{window.removeEventListener("keydown",key);document.removeEventListener("pointerdown",outside);};
 },[open,dropdown]);
 if(path.startsWith("/admin"))return null;
 const menuHover=(name:"districts"|"about")=>({
  onPointerEnter:(event:ReactPointerEvent<HTMLDivElement>)=>{if(event.pointerType==="mouse"&&!window.matchMedia(compactHeaderQuery).matches)setDropdown(name);},
  onPointerLeave:(event:ReactPointerEvent<HTMLDivElement>)=>{if(event.pointerType==="mouse"&&!window.matchMedia(compactHeaderQuery).matches)setDropdown(previous=>previous===name?null:previous);},
  onBlur:(event:ReactFocusEvent<HTMLDivElement>)=>{if(event.relatedTarget&&!event.currentTarget.contains(event.relatedTarget as Node))setDropdown(previous=>previous===name?null:previous);},
 });
 const aboutLinks=[["/services",t("Other Services","Dịch vụ khác")],["/vinhomes",t("Vinhomes collection","Bộ sưu tập Vinhomes")],["/tips-and-news",t("Tips & News","Cẩm nang & tin tức")],["/contact",t("Contact","Liên hệ")],["/landlords",t("Landlords","Dành cho chủ nhà")]];
 return <header className="site-header rental-site-header" ref={header}>
  {/* Runs before the header is drawn, so visitors who switched Xmas off never see its layout. */}
  {HOME_FESTIVE_LIGHTS_ENABLED && <script dangerouslySetInnerHTML={{ __html: FESTIVE_PREPAINT }}/>}
  {HOME_FESTIVE_LIGHTS_ENABLED && path === "/" && <HomeFernBand/>}
  <div className="top-strip"><div className="container rental-header-band"><div className="rental-band-contact"><BackNavigation/><a className="top-strip-phone" href={`tel:${content.settings.contact_phone.replace(/[^+\d]/g,"")}`}><Phone size={16}/><span>{content.settings.contact_phone}</span></a>{HOME_FESTIVE_LIGHTS_ENABLED&&<HeaderMusic/>}</div><div className="top-strip-actions"><ServiceAppsMenu className="gary-apps-menu--header" onFollow={close} onOpen={()=>setDropdown(null)} onOpenChange={setServicesOpen} hover suspended={dropdown!==null||favouritesOpen||preferencesOpen}/><div className="top-strip-favourites"><FavouritesDropdown onOpen={close} onOpenChange={setFavouritesOpen} suspended={dropdown!==null||preferencesOpen||servicesOpen}/></div><HeaderAccountMenu key={pathname} onOpen={close} customerIdentity={path === "/account" || path === "/saved"}/></div></div></div>
  <div className="header-nav"><div className="container header-inner"><Brand/><nav className={open?"main-nav nav-open":"main-nav"} id="site-navigation" aria-label={t("Main navigation","Điều hướng chính")}>
   <div className="desktop-favourites"><FavouritesDropdown onOpen={close} onOpenChange={setFavouritesOpen} hover suspended={dropdown!==null||preferencesOpen||servicesOpen}/></div>
   <div className="district-navigation" {...menuHover("districts")}>
    <button ref={districtTrigger} type="button" aria-expanded={dropdown==="districts"} aria-controls="apartment-districts" onClick={()=>setDropdown(dropdown==="districts"?null:"districts")}>
     <span className="public-nav-leading-icon" aria-hidden="true"><Building2 size={18}/></span>
     <span>{t("Apartments","Căn hộ")}</span><ChevronDown className="public-nav-chevron" size={13} aria-hidden="true"/>
    </button>
    <div className="public-nav-submenu">
     <div hidden={dropdown!=="districts"} inert={dropdown!=="districts"} className="district-dropdown" id="apartment-districts">
      <Link href="/homes?type=Apartment" onClick={close}>{t("All apartments","Tất cả căn hộ")}<ArrowUpRight size={14} aria-hidden="true"/></Link>
      {content.neighbourhoods.map(n=><Link key={n.slug} href={`/homes?type=Apartment&district=${n.slug}`} onClick={close}>{n.name}<ArrowUpRight size={13} aria-hidden="true"/></Link>)}
     </div>
    </div>
   </div>
   <div className="about-navigation" {...menuHover("about")}>
    <button ref={aboutTrigger} type="button" aria-expanded={dropdown==="about"} aria-controls="about-navigation-links" onClick={()=>setDropdown(dropdown==="about"?null:"about")} onKeyDown={event=>{if(event.key==="ArrowDown"){event.preventDefault();setDropdown("about");queueMicrotask(()=>aboutMenu.current?.querySelector<HTMLAnchorElement>("a")?.focus());}}}>
     <span className="public-nav-leading-icon" aria-hidden="true"><Info size={18}/></span>
     <span>{t("About Us","Về chúng tôi")}</span><ChevronDown className="public-nav-chevron" size={13} aria-hidden="true"/>
    </button>
    <div className="public-nav-submenu">
     <div ref={aboutMenu} hidden={dropdown!=="about"} inert={dropdown!=="about"} id="about-navigation-links" className="about-dropdown" onKeyDown={event=>{const links=Array.from(aboutMenu.current?.querySelectorAll<HTMLAnchorElement>("a")||[]),index=links.indexOf(event.target as HTMLAnchorElement);if(index<0||!["ArrowDown","ArrowUp","Home","End"].includes(event.key))return;event.preventDefault();links[event.key==="Home"?0:event.key==="End"?links.length-1:(index+(event.key==="ArrowDown"?1:-1)+links.length)%links.length]?.focus();}}>
      {aboutLinks.map(([href,label])=><Link key={href} href={href} onClick={close}>{label}<ArrowUpRight size={15} aria-hidden="true"/></Link>)}
     </div>
    </div>
   </div>
   <Link className="button button-small header-feedback" href="/feedback" onClick={close}>{t("Feedback","Phản hồi")}<ArrowUpRight size={15}/></Link>
   <div className="mobile-app-services" onKeyDownCapture={event=>{
    if(event.key!=="Escape"||!open||event.currentTarget.querySelector(".gary-apps-menu[open]"))return;
    event.preventDefault();
    event.stopPropagation();
    close();
    menu.current?.focus({preventScroll:true});
   }}><ServiceAppsMenu onFollow={close} onOpen={()=>setDropdown(null)} onOpenChange={setServicesOpen} suspended={dropdown!==null||favouritesOpen||preferencesOpen}/></div>
  </nav><div className="header-actions"><SitePreferences onOpen={close} onOpenChange={setPreferencesOpen} hover suspended={open||dropdown!==null||favouritesOpen||servicesOpen}/><button ref={menu} className="mobile-menu icon-button" type="button" aria-label={open?t("Close menu","Đóng menu"):t("Open menu","Mở menu")} aria-controls="site-navigation" aria-expanded={open} onClick={()=>{setOpen(!open);setDropdown(null);}}><Menu02Icon/></button></div></div></div>
 </header>;
}
type FooterItem={href:string;label:string;icon?:typeof Phone};
function FooterItems({items}:{items:FooterItem[]}){
 return <>{items.map(({href,label,icon:Icon})=>href.startsWith("/")?<Link key={href} href={href}>{label}{Icon&&<Icon size={15} aria-hidden="true"/>}</Link>:<a key={href} href={href}>{label}{Icon&&<Icon size={15} aria-hidden="true"/>}</a>)}</>;
}
function FooterAccordion({title,children}:{title:string;children:ReactNode}){
 return <details className="footer-accordion" name="gary-footer-menus"><summary><h3>{title}</h3><ChevronDown size={18} aria-hidden="true"/></summary><div className="footer-accordion-links">{children}</div></details>;
}
export function Footer(){
 const {t,content,portalOrigins}=useSite(),path=unlocalizedPath(usePathname());
 if(path.startsWith("/admin"))return null;
 const s=content.settings;
 const rentals:FooterItem[]=[
  {href:"/homes?type=Apartment",label:t("Apartments","Căn hộ")},
  {href:"/homes",label:t("All rentals","Tất cả nhà cho thuê")},
  {href:"/neighbourhoods",label:t("Neighbourhoods","Khu vực")},
  {href:"/vinhomes",label:t("Vinhomes collection","Bộ sưu tập Vinhomes")},
 ];
 const company:FooterItem[]=[
  {href:"/activities?category=team",label:t("Our team","Đội ngũ")},
  {href:"/feedback",label:t("Feedback","Phản hồi")},
  {href:"/services",label:t("Other Services","Dịch vụ khác")},
  {href:"/tips-and-news",label:t("Tips & News","Cẩm nang & tin tức")},
  {href:"/landlords",label:t("Landlords","Dành cho chủ nhà")},
 ];
 const account:FooterItem[]=[
  {href:"/saved",label:t("My Favourites","Nhà yêu thích")},
  {href:"/account",label:t("Customer portal","Cổng khách hàng")},
  {href:`${portalOrigins.staff}/admin`,label:t("Staff portal","Cổng nhân viên")},
 ];
 const contact:FooterItem[]=[
  {href:`tel:${s.contact_phone.replace(/[^+\d]/g,"")}`,label:s.contact_phone,icon:Phone},
  {href:`mailto:${s.contact_email}`,label:s.contact_email,icon:ArrowUpRight},
  {href:"/contact",label:t("Send a rental enquiry","Gửi yêu cầu thuê nhà"),icon:ArrowUpRight},
 ];
 const legal:FooterItem[]=[{href:"/privacy",label:t("Privacy policy","Chính sách bảo mật")},{href:"/credits",label:t("Photo credits","Nguồn ảnh")}];
 const address=<a className="footer-location" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.contact_address)}`} target="_blank" rel="noreferrer"><MapPin size={17} aria-hidden="true"/>{s.contact_address}</a>;
 return <><footer className="site-footer rental-footer"><div className="container">
  <div className="footer-top">
   <div className="footer-intro"><p>{t("Serviced apartments and property rentals in Hanoi. Contact Gary Home for current availability and lease terms.","Căn hộ dịch vụ và bất động sản cho thuê tại Hà Nội. Liên hệ Gary Home để xác nhận tình trạng và điều kiện thuê.")}</p><div className="footer-desktop-address">{address}</div></div>
   <div className="footer-desktop-menus">
    <div className="footer-column"><h3>{t("Rental properties","Bất động sản cho thuê")}</h3><FooterItems items={rentals}/></div>
    <div className="footer-column"><h3>Gary Home</h3><FooterItems items={company}/><FooterItems items={account}/></div>
    <div className="footer-column"><h3>{t("Contact Gary Home","Liên hệ Gary Home")}</h3><FooterItems items={contact}/></div>
   </div>
   <nav className="footer-mobile-menus" aria-label={t("Footer navigation","Điều hướng cuối trang")}>
    <FooterAccordion title={t("Rental properties","Bất động sản cho thuê")}><FooterItems items={rentals}/></FooterAccordion>
    <FooterAccordion title="Gary Home"><FooterItems items={company}/></FooterAccordion>
    <FooterAccordion title={t("My account","Tài khoản của tôi")}><FooterItems items={account}/></FooterAccordion>
    <FooterAccordion title={t("Contact & help","Liên hệ & hỗ trợ")}><FooterItems items={contact}/>{address}<div className="footer-legal-links"><FooterItems items={legal}/></div></FooterAccordion>
   </nav>
  </div>
  <CurrencyNotice/>
  <div className="footer-bottom"><span>© {new Date().getFullYear()} Gary Home.</span><div className="footer-desktop-legal"><FooterItems items={legal}/></div></div>
 </div></footer><FloatingContact/>{path!=="/feedback"&&<FeedbackWidget/>}{HOME_FESTIVE_LIGHTS_ENABLED&&<GiftOffer/>}</>;
}
