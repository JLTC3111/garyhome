"use client";
import { localizedPath } from "@/lib/localized-routes";
import { generateListingSlug } from "@/lib/listing-url";
import { publicUrlFor } from "@/lib/public-url";
import { galleryPhotoMetadata } from "@/lib/image-metadata";
import { SeoEditorPanel } from "./seo-editor-panel";
import { useSite } from "./site-context";
import { propertySeoText, siteDescription } from "@/lib/seo-text";
import { documentTitle } from "@/lib/document-titles";
import { propertyTitle } from "@/lib/rentals";
import type { EditorialArticle } from "@/lib/editorial";
import type { Language, Property, Settings } from "@/lib/types";

const languages = ["en", "vi"] as const;

function draftPageUrl(slug: string, origin: string, language: Language, kind: "property" | "article") {
  const address = publicUrlFor(slug, origin, kind);
  if (address === slug) return "";
  const url = new URL(address);
  url.pathname = localizedPath(url.pathname, language);
  return url.href;
}

export function PropertySeoPanel({ property, automatic }: { property: Property; automatic: boolean }) {
  const { publicOrigin, content, t } = useSite();
  const area = content.neighbourhoods.find(row => row.slug === property.district_slug);
  const slug = automatic ? generateListingSlug(property, content.properties) : property.slug;
  return <SeoEditorPanel key={property.id} inputs={languages.map(language => {
    const heading = propertyTitle(property, language, area?.name);
    return {
      url: draftPageUrl(slug, publicOrigin, language, "property"), language,
      ...propertySeoText(property, language, area?.name),
      text: [language === "vi" ? property.overview_vi || property.description_vi : property.overview_en || property.description_en,
        language === "vi" ? property.location_vi || area?.description_vi : property.location_en || area?.description_en,
        language === "vi" ? property.furnishings_vi : property.furnishings_en].filter(Boolean).join("\n\n"),
      headings: [{ level: 1, text: heading }],
      images: property.images.map(src => ({
        src,
        alt: galleryPhotoMetadata(src, property.image_metadata, language, "").alt || heading,
      })),
      links: [],
    };
  })} note={t("The preview uses the published title and description rules. Gallery checks use each photo’s alt text and fall back to the listing title. The published audit covers related listings and navigation.", "Bản xem trước dùng quy tắc tiêu đề và mô tả của trang đã đăng. Phần kiểm tra ảnh dùng văn bản thay thế của từng ảnh hoặc tiêu đề tin đăng khi chưa có văn bản thay thế. Báo cáo trang đã đăng kiểm tra các tin liên quan và điều hướng.")}/>;
}

export function ArticleSeoPanel({ article }: { article: EditorialArticle }) {
  const { publicOrigin, t } = useSite();
  return <SeoEditorPanel key={article.id} inputs={languages.map(language => {
    const title = article[`title_${language}`];
    const description = article[`summary_${language}`];
    return {
      url: draftPageUrl(article.slug, publicOrigin, language, "article"), language,
      title: title ? `${title} | Gary Home` : "", description,
      text: [description, ...article.sections.map(section => section[`body_${language}`])].join("\n\n"),
      headings: [{ level: 1, text: title }, ...article.sections.map(section => ({ level: 2, text: section[`heading_${language}`] }))],
      links: article.sources.map(source => ({ href: source.url, text: source.title })),
      images: article.image_url ? [{ src: article.image_url, alt: language === "vi" ? "Ảnh bìa bài viết" : "Article cover photo" }] : [],
    };
  })} note={t("The preview uses the article’s title, summary and address for the selected content language.", "Bản xem trước dùng tiêu đề, tóm tắt và địa chỉ của bài viết theo ngôn ngữ nội dung đã chọn.")}/>;
}

export function HomepageSeoPanel({ settings }: { settings: Settings }) {
  const { publicOrigin, t } = useSite();
  return <SeoEditorPanel inputs={languages.map(language => ({
    url: new URL(localizedPath("/", language), publicOrigin).href, language, title: documentTitle("/", language, []) || "Gary Home",
    description: siteDescription(language),
    text: language === "vi" ? settings.hero_text_vi : settings.hero_text_en,
    headings: [{ level: 1, text: language === "vi" ? settings.hero_title_vi : settings.hero_title_en }],
    images: [], links: [],
  }))} note={t("This review covers the editable homepage introduction. The search title and description come from the existing Metadata API. Scan the published homepage for the complete page, images and links.", "Kiểm tra phần giới thiệu trang chủ có thể chỉnh sửa. Tiêu đề và mô tả tìm kiếm lấy từ Metadata API hiện có. Quét trang chủ đã đăng để kiểm tra toàn bộ nội dung, ảnh và liên kết.")}/>;
}
