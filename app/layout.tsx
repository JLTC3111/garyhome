import { cookies, headers } from "next/headers";
import { LANGUAGE_BOOTSTRAP } from "@/lib/language";
import { CURRENCY_COOKIE, currencyValue } from "@/lib/currency";
import { getExchangeRate } from "@/lib/exchange-rate-server";
import { loadPageContent, pageMetadata, siteUrl, requestLanguage } from "@/lib/seo";
import type { Metadata } from "next";
import "./fonts.css";
import "./globals.css";
import "./portal.css";
import "./portal-help.css";
import "./interactions.css";
import "./portal-access.css";
import "./select.css";
import "./rubber-segment.css";
import "./rental.css";
import "./embla-gallery.css";
import "./customer-experience.css";
import "./mobile-refinements.css";
import "./contact-widget.css";
import "./music-button.css";
import "./chat-messages.css";
import "./feedback-widget.css";
import "./gift-offer.css";
import "./staff-mobile-updates.css";
import "./staff-inbox.css";
import "./password-access.css";
import "./team-experience.css";
import "./studio-navigation.css";
import "./about-pages.css";
import "./collection-motion.css";
import "./mini-sticker-peel.css";
import "./area-gallery.css";
import "./shiny-button.css";
import "./swipe-row.css";
import "./loading-states.css";
import "./lattice-loader.css";
import "./counter.css";
import "./swipe-toast.css";
import "../shared/editor-workspace/styles.css";
import "./editor-drawer.css";
import "./editorial-studio.css";
import "./listing-management.css";
import "../components/seo-editor-panel.css";
import "./rental-id-search.css";
import "./site-preferences.css";
import "../shared/gary-apps/styles.css";
import { SiteProvider } from "@/components/site-context";
import { InteractionProvider } from "@/components/interaction-provider";
import { Header, Footer } from "@/components/site-shell";
import { DocumentTitle } from "@/components/document-title";
import { PublicThemeProvider } from "@/components/public-theme-provider";
import { HOME_THEME_PREFERENCE_BOOTSTRAP, PUBLIC_THEME_SCOPE_BOOTSTRAP } from "@/lib/public-theme";
import { publicContentPath } from "@/lib/public-content";
import { publicBackend } from "@/lib/public-backend";
import { mayShowSeedContent } from "@/lib/server";
import { homePortalOrigins } from "@/lib/site-origin";
import "./public-theme.css";
import "./gary-network-cards.css";
import "./studio-theme.css";
import "./ui-motion.css";
import "./action-buttons.css";
import "../components/react-bits/pulse-heart.css";
import "../components/react-bits/specular-button.css";
import "../components/react-bits/fold-send.css";
import "../components/react-bits/sling-burst.css";
import "./header-account.css";
import "./public-mobile-navigation.css";

// Request-specific language, currency and host preferences keep this layout
// dynamic. Anonymous CMS reads use the bounded public content cache.

export async function generateMetadata():Promise<Metadata>{
  const base=await pageMetadata("/");
  return {...base,metadataBase:new URL(siteUrl()),icons:{icon:[{url:"/favicon.png",type:"image/png",sizes:"32x32"},{url:"/favicon-192.png",type:"image/png",sizes:"192x192"},{url:"/favicon.ico",type:"image/x-icon",sizes:"32x32"},{url:"/favicon.svg",type:"image/svg+xml",sizes:"any"}],shortcut:"/favicon.png",apple:[{url:"/apple-touch-icon.png",type:"image/png",sizes:"180x180"}]}};
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const requestHeaders = await headers();
  const contentPath = publicContentPath(requestHeaders.get("x-gary-content-path") || "/shell");
  const [content, exchangeRate] = await Promise.all([loadPageContent(contentPath), getExchangeRate()]);
  const initial = { ...content, backend: publicBackend(), contentPath, exchangeRate, seedPreview: mayShowSeedContent(), publicOrigin: siteUrl(), publicPath: requestHeaders.get("x-gary-public-path") || undefined, portalOrigins: homePortalOrigins(requestHeaders.get("host")) };
  const preferences = await cookies();
  const initialLanguage=await requestLanguage();
  const initialCurrency=currencyValue(preferences.get(CURRENCY_COOKIE)?.value);
  return (
    // The head bootstrap can add the temporary language-pending attribute before
    // hydration. Limit this escape hatch to the intentional root attributes.
    <html lang={initialLanguage} data-home-public={initial.publicPath ? "true" : "false"} suppressHydrationWarning>
      <head><script id="gary-home-theme-bootstrap" dangerouslySetInnerHTML={{__html:HOME_THEME_PREFERENCE_BOOTSTRAP}}/><script id="gary-home-theme-scope" dangerouslySetInnerHTML={{__html:PUBLIC_THEME_SCOPE_BOOTSTRAP}}/><link rel="preload" href="/fonts/be-vietnam-pro-400.woff2" as="font" type="font/woff2" crossOrigin="anonymous"/><link rel="preload" href="/fonts/be-vietnam-pro-500.woff2" as="font" type="font/woff2" crossOrigin="anonymous"/><script id="gary-language-bootstrap" dangerouslySetInnerHTML={{__html:LANGUAGE_BOOTSTRAP}}/><style>{`html[data-language-pending] body{visibility:hidden}`}</style></head>
      <body><PublicThemeProvider><InteractionProvider><SiteProvider initial={initial} initialLanguage={initialLanguage} initialCurrency={initialCurrency}><DocumentTitle/><a className="skip-link" href="#main-content">{initialLanguage==="vi"?"Đến nội dung chính":"Skip to content"}</a><Header /><main id="main-content">{children}</main><Footer /></SiteProvider></InteractionProvider></PublicThemeProvider></body>
    </html>
  );
}
