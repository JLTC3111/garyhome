"use client";
import { useEffect, useState } from "react";
import Link from "./localized-link";
import { useSite } from "./site-context";
import { ClientEnquiryConversation } from "./client-enquiry-conversation";
import { GUEST_ENQUIRY_TOKEN_PATTERN } from "@/lib/guest-enquiries";

export function GuestEnquiryPage() {
  const { t } = useSite();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let currentToken: string | null = null;
    const readLink = () => {
      const hash = window.location.hash.slice(1);
      if (hash === "main-content" && currentToken) {
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search + "#" + currentToken);
        return;
      }
      currentToken = GUEST_ENQUIRY_TOKEN_PATTERN.test(hash) ? hash : null;
      setToken(currentToken);
    };
    readLink(); window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, []);
  return <section className="container section guest-enquiry-page"><div className="contact-form-card guest-enquiry-card">
    <h1>{t("Your private conversation", "Cuộc trao đổi riêng tư của bạn")}</h1>
    {token === undefined ? <p role="status">{t("Loading…", "Đang tải…")}</p> : token ? <ClientEnquiryConversation key={token} access={{ token }}/> : <>
      <p>{t("Open the private link you saved after submitting your enquiry to read or send messages.", "Mở liên kết riêng tư đã lưu sau khi gửi yêu cầu để đọc hoặc gửi lời nhắn.")}</p>
      <Link className="button" href="/contact">{t("Contact Gary Home", "Liên hệ Gary Home")}</Link>
    </>}
  </div></section>;
}
