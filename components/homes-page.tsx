"use client";
import Link from "./localized-link";
import { localizedPath } from "@/lib/localized-routes";
import { useEffect, useState } from "react";
import { formatPriceQuote } from "@/lib/property-pricing";
import { useRouter,useSearchParams } from "next/navigation";
import { ArrowUpRight, Heart, MapPin, X } from "lucide-react";
import { useSite } from "./site-context";
import { useSearchableListings } from "./use-listing-parts";
import { PropertyCard } from "./property-card";
import { PropertyOrderControls } from "./property-order-controls";
import { applyPropertyOrder } from "@/lib/property-order";
import { SearchForm } from "./search-form";
import { SelectField } from "./select-field";
import Counter from "./react-bits/counter";
import { budgetForCurrency,filterProperties,propertySearchTerms,readFilters } from "@/lib/property-search";
import { amenityLabel, typeLabel } from "@/lib/rentals";
// Each card is about 4 KB of HTML, so show a page of them at a time. Search and
// filters still cover every listing. The count is kept for Back within this visit.
const PAGE=24;
let remembered={key:"",count:PAGE};

export function HomesPage({savedOnly=false}:{savedOnly?:boolean}){
 const {t,language,content,saved,currency,setCurrency,exchangeRate}=useSite(),router=useRouter(),params=useSearchParams();const filters=readFilters(params),{listings,pending,failed}=useSearchableListings(content,filters.q||""),matches=filterProperties(listings,filters,{currency,exchangeRate,neighbourhoods:content.neighbourhoods}).filter(p=>!savedOnly||saved.includes(p.id)),found=filters.sort||savedOnly?matches:applyPropertyOrder(matches,content.propertyOrders?.listings);
 useEffect(()=>{if(filters.currency==="USD"||filters.currency==="VND")setCurrency(filters.currency);},[filters.currency,setCurrency]);
 const listKey=(savedOnly?"saved?":"homes?")+params.toString(),[shown,setShown]=useState(()=>remembered),limit=shown.key===listKey?shown.count:PAGE;
 function showMore(){remembered={key:listKey,count:limit+PAGE};setShown(remembered);}
 const base=savedOnly?"/saved":localizedPath("/homes",language);
 const keywordTerms=propertySearchTerms(filters.q||"");
 function change(key:string,value:string){const query=new URLSearchParams(params.toString());query.delete(key);if(value)query.set(key,value);router.replace(`${base}?${query.toString()}`,{scroll:false});}
 const budget=budgetForCurrency(filters,currency,exchangeRate);
 function label(key:string,value:string){
  if(key==="district")return content.neighbourhoods.find(n=>n.slug===value)?.name||value;
  if(key==="type")return typeLabel(value,language);
  if(key==="amenity")return value.split(",").map(a=>amenityLabel(a,language)).join(", ");
  if(key==="min"||key==="max")return `${key==="min"?"≥":"≤"} ${formatPriceQuote({min:Number(budget[key]),max:null,currency:budget.currency,approximate:false,fallback:false},language)}`;
  if(key==="beds")return `${value}+ ${t("beds","phòng ngủ")}`;
  if(key==="baths")return `${value}+ ${t("baths","phòng tắm")}`;
  return value;
 }
 const active=Object.entries(filters).filter(([key,value])=>value&&!['sort','period','listing','currency'].includes(key));
 return <div className="container catalogue rental-catalogue"><div className="breadcrumbs"><Link href="/">{t("Home","Trang chủ")}</Link><span>/</span>{savedOnly?t("My Favourites","Nhà yêu thích"):t("Hanoi rentals","Nhà cho thuê Hà Nội")}</div><div className="catalogue-heading"><div className="eyebrow">GARY HOME · {t("FOR RENT","CHO THUÊ")}</div><h1>{savedOnly?t("My Favourites","Nhà yêu thích"):t("Rent a place in Hanoi.","Tìm nhà cho thuê tại Hà Nội.")}</h1><p>{savedOnly?t("Your saved properties, ready for a closer look.","Những bất động sản bạn đã lưu để tìm hiểu thêm."):t("Search by area, property type and the details that matter to you.","Tìm theo khu vực, loại hình và những chi tiết bạn cần.")}</p></div>{!savedOnly&&<PropertyOrderControls scope="listings" properties={filterProperties(content.properties,{})}/>}<SearchForm key={params.toString()} compact initial={filters} action={base} savedOnly={savedOnly}/><div className="results-bar"><span role="status"><strong><Counter value={found.length} fontSize="inherit" motionBlur={false} announce/></strong> {t("rental properties","bất động sản cho thuê")}</span><label>{t("Sort by","Sắp xếp")}<SelectField className="rental-search-sort" popupClassName="rental-search-popup" value={filters.sort||""} onValueChange={value=>change("sort",value)}><option value="">{content.propertyOrders?.listings?.length?t("Custom order","Thứ tự đã sắp xếp"):t("Newest first","Mới nhất")}</option><option value="price-low">{t("Price: low to high","Giá tăng dần")}</option><option value="price-high">{t("Price: high to low","Giá giảm dần")}</option><option value="newest">{t("Newest first","Mới nhất")}</option></SelectField></label></div>{active.length>0&&<div className="active-filters">{active.map(([key,value])=><button type="button" key={key} onClick={()=>change(key,"")}>{label(key,value!)}<X size={12}/></button>)}</div>}{(pending||failed)&&<p className="rental-budget-note" role="status">{failed?t("Full descriptions couldn’t be searched. These results match titles, areas and amenities.","Chưa thể tìm trong phần mô tả chi tiết. Kết quả này dựa trên tiêu đề, khu vực và tiện nghi."):t("Checking listing descriptions…","Đang tìm trong phần mô tả…")}</p>}{found.length?<div className="property-grid catalogue-grid">{found.slice(0,limit).map(p=><PropertyCard key={p.id} property={p} keywordTerms={keywordTerms} peelListingCode={!savedOnly}/>)}</div>:!pending&&<div className="empty-state spacious"><Heart size={33}/><h2>{t("Let’s refine your search.","Cùng điều chỉnh tìm kiếm.")}</h2><p>{savedOnly?t("Use a property’s heart button to add it here.","Nhấn trái tim trên tin đăng để thêm vào đây."):t("No properties match these filters. Try another area or ask for a personal search.","Chưa có bất động sản phù hợp. Thử khu vực khác hoặc liên hệ để được tìm nhà riêng.")}</p><Link className="button" href="/homes">{t("View all rentals","Xem tất cả nhà cho thuê")}<ArrowUpRight size={17}/></Link><Link className="text-link" href="/contact">{t("Contact us","Liên hệ")}</Link></div>}{found.length>limit&&<button type="button" className="button button-outline activity-show-more" onClick={showMore}>{t("Show more homes","Xem thêm nhà")} · {found.length-limit}</button>}<div className="catalogue-note"><MapPin size={18}/><p>{t("Availability, prices and lease lengths are confirmed by the team before a viewing.","Đội ngũ sẽ xác nhận tình trạng, giá và thời hạn thuê trước buổi xem nhà.")}</p><Link href="/saved">{t("My Favourites","Nhà yêu thích")}<ArrowUpRight size={16}/></Link></div></div>;
}
