"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { FESTIVE_PREPAINT, useFestiveMotion } from "./use-festive-motion";
import { ContentImage } from "./content-image";
import Link from "./localized-link";
import { ArrowRight, ArrowUpRight, Home, MapPin, PlaneTakeoff } from "lucide-react";
import { useSite } from "./site-context";
import { PropertyOrderControls } from "./property-order-controls";
import { applyPropertyOrder } from "@/lib/property-order";
import { SearchForm } from "./search-form";
import { PropertyCard } from "./property-card";
import { HomeFaq } from "./home-faq";
import { Activities } from "./activities";
import { BlurFade } from "./magicui/blur-fade";
import Counter from "./react-bits/counter";
import { ShinyButton } from "./magicui/shiny-button";
import TechText from "./react-bits/tech-text";
import { DistrictGallery } from "./district-gallery";
import { VinhomesCollection } from "./vinhomes-collection";
import { ServiceAppsSection } from "./service-apps";
import { filterProperties } from "@/lib/property-search";
import type { PublicFeedback } from "@/lib/submissions";
import { HOME_FESTIVE_LIGHTS_ENABLED } from "@/lib/home-festive-lights";
import "./home-festive-lights.css";

const FestiveLights = HOME_FESTIVE_LIGHTS_ENABLED
  ? dynamic(() => import("./home-festive-lights").catch(() => ({ default: () => null })), { ssr: false })
  : null;

const PhotoSnow = HOME_FESTIVE_LIGHTS_ENABLED
  ? dynamic(() => import("./home-seasonal-effects").then(m => m.HomePhotoSnow, () => () => null), { ssr: false })
  : null;

export function HomePage({reviews=[],feedbackUnavailable=false,night=false}:{reviews?:PublicFeedback[];feedbackUnavailable?:boolean;night?:boolean}){
 const {content,t,language}=useSite();const rentals=filterProperties(content.properties,{}),featured=applyPropertyOrder(rentals,content.propertyOrders?.home).slice(0,6);
 const { enabled } = useFestiveMotion();
 const seasonal = !!FestiveLights && enabled;
 const [strandRetained, setStrandRetained] = useState(false);
 const showStrand = seasonal || strandRetained;
 useEffect(() => {
   // Once React has removed the seasonal class, the pre-hydration guard can go.
   if (!seasonal) document.documentElement.removeAttribute("data-home-xmas-off");
 }, [seasonal]);
 const published=rentals;
 const heading=(language==="vi"?content.settings.hero_title_vi:content.settings.hero_title_en).split("\n");
 return <>
  {FestiveLights && <script dangerouslySetInnerHTML={{ __html: FESTIVE_PREPAINT }}/>}
  <section className={`hero restored-hero${showStrand ? " hero-with-string-lights" : ""}`}>
      {showStrand && FestiveLights && <FestiveLights enabled={seasonal} retainStrand={setStrandRetained}/>}
      <div className="container hero-grid">
        <div className="hero-copy">
          <div className="eyebrow"><span/>{t("GOOD PLACES. BETTER BEGINNINGS.", "MỘT NƠI TỐT. KHỞI ĐẦU ĐẸP.")}</div>
          <h1 className="hero-headline">{heading.flatMap((line, index) => [index > 0 ? "\n" : null, <TechText
            key={language+index+line}
            text={line}
            className={index > 0 ? "hero-headline-accent" : ""}
            style={{ fontStyle: index > 0 ? "italic" : "normal" }}
            fontWeight={600}
            fontSize={150}
            align="left"
            reveal="letter"
            dashLength={4}
            dashGap={2}
            specks={15}
            intro="none"
            introDuration={2}
            clickKick
            guides={false}
            sweep={false}
            labels={false}
            draggable={false}
            fitToText
          />])}</h1>
          <p>{language === "en" ? content.settings.hero_text_en : content.settings.hero_text_vi}</p>
          <ShinyButton className="visa-service-link" href="https://visa.garyhome.vn/" target="_blank" rel="noopener noreferrer"><PlaneTakeoff size={18}/>{t("Visa support · Gary Visa Service","Hỗ trợ thị thực · Gary Visa Service")}<ArrowUpRight size={16}/></ShinyButton>
          <div className="hero-location"><MapPin size={17}/>{t("Rooted in Hanoi. Here for you.", "Am Hiểu Hà Nội. Đồng Hành Cùng Bạn.")}</div>
          <div className="hero-collection">
            <span className="collection-avatars" aria-hidden="true">{published.slice(0, 3).map(p => <ContentImage key={p.id} src={p.images[0] || "/images/apartments/hero.jpg"} alt="" width={36} height={36} sizes="36px" loading="lazy"/>)}</span>
            <span><strong><Counter value={published.length} fontSize="inherit" motionBlur={false} announce/></strong> {t("homes to discover", "căn nhà để khám phá")}<small>{t("Your next chapter, thoughtfully chosen.", "Chọn tổ ấm cho chương mới của bạn.")}</small></span>
          </div>
        </div>
        <div className="hero-visual">
          {/* CSS shows one of these. A hidden lazy photo is not downloaded, so only the likelier one starts early. */}
          <ContentImage className="hero-photo home-hero-photo-light" src={content.settings.hero_image} alt={t("Light-filled Gary Home apartment with a dining area and leafy views in Tây Hồ", "Căn hộ Gary Home đầy ánh sáng, có bàn ăn và tầm nhìn xanh tại Tây Hồ")} width={900} height={680} sizes="(max-width: 900px) 100vw, 50vw" loading={night?"lazy":"eager"} fetchPriority="high"/>
          <ContentImage className="hero-photo home-hero-photo-dark" src="/images/apartments/hanoi-after-dark.jpg" alt={t("Apartment living room overlooking the city at dusk", "Phòng khách căn hộ nhìn ra thành phố lúc chạng vạng")} width={1536} height={1024} sizes="(max-width: 900px) 100vw, 50vw" loading={night?"eager":"lazy"} fetchPriority="high"/>
          {seasonal && PhotoSnow && <PhotoSnow/>}
          <div className="hero-photo-label" data-xmas={seasonal ? "on" : "off"}><span className="live-dot"/>{t("A LITTLE PIECE OF HANOI", "MỘT GÓC NHỎ HÀ NỘI")}</div>
          <div className="hero-note"><span className="hero-note-icon"><Home size={21}/></span><span>{t("More than an address.", "Hơn một địa chỉ.")}<strong>{t("A place to belong.", "Là nơi thuộc về.")}</strong></span><svg viewBox="0 0 54 44" aria-hidden="true"><path d="M2 39C18 44 40 29 39 12c-1-13-15-14-17-4-3 14 18 22 28 11m-9-2 10 1-2 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/></svg></div>
        </div>
      </div>
      <div className="container hero-search">
        <SearchForm showSuggestions/>
      </div>
    </section>
  <section className="section container rental-featured"><BlurFade className="section-heading"><div><div className="eyebrow">{t("AVAILABLE TO DISCOVER","KHÁM PHÁ NHÀ CHO THUÊ")}</div><h2>{t("Find your next rental in Hanoi.","Tìm nhà thuê tiếp theo tại Hà Nội.")}</h2><p>{t("Compare property details, keep your favourites and request a viewing.","So sánh thông tin, lưu yêu thích và đặt lịch xem nhà.")}</p></div><Link className="text-link" href="/homes">{t("View all rentals","Tất cả nhà cho thuê")}<ArrowUpRight size={18}/></Link></BlurFade><PropertyOrderControls scope="home" properties={rentals}/><div className="property-grid">{featured.map(p=><PropertyCard key={p.id} property={p} pulseFavourite peelListingCode/>)}</div>{!featured.length&&<div className="empty-state"><h3>{t("Tell us what you’re looking for.","Chia sẻ nhu cầu tìm nhà của bạn.")}</h3><Link className="button" href="/contact">{t("Contact Gary Home","Liên hệ Gary Home")}<ArrowRight size={16}/></Link></div>}</section>
  <section className="neighbourhood-section bounce-district-section">
    <div className="section container">
      <div className="section-heading">
        <div><div className="eyebrow">{t("DISTRICTS & NEIGHBOURHOODS","QUẬN & KHU VỰC")}</div><h2>{t("Choose your part of Hanoi.","Chọn khu vực bạn muốn sống.")}</h2></div>
        <Link className="text-link" href="/neighbourhoods">{t("Explore areas","Khám phá khu vực")}<ArrowUpRight size={18}/></Link>
      </div>
      <p className="district-gallery-note">{t("A neighbourhood for every kind of day. Explore Hanoi’s districts and Vinhomes communities.","Mỗi khu phố, một nhịp sống riêng. Khám phá các khu vực Hà Nội và cộng đồng Vinhomes.")}</p>
      <DistrictGallery/>
    </div>
  </section>
  <VinhomesCollection/>

  <Activities reviews={reviews} reviewsUnavailable={feedbackUnavailable}/>
  <ServiceAppsSection className="container section"/>
  <HomeFaq/>
  <section className="container rental-home-contact"><div><div className="eyebrow">GARY HOME</div><h2>{t("Let’s arrange your next viewing.","Cùng sắp xếp buổi xem nhà tiếp theo.")}</h2><p>{t("Send your preferred properties and let the team confirm availability and lease terms.","Gửi những căn nhà bạn quan tâm để đội ngũ xác nhận tình trạng và điều kiện thuê.")}</p></div><ShinyButton href="/contact">{t("Contact us","Liên hệ")}<ArrowUpRight size={18}/></ShinyButton></section>
 </>;
}
