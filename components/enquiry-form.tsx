"use client";
import { useState, type FormEvent } from "react";
import Link from "./localized-link";
import { ArrowUpRight, Check, Mail, Phone } from "lucide-react";
import { useSite } from "./site-context";
import { fetchWithDeadline } from "@/lib/requests";
import { studioText } from "@/lib/studio-i18n";
import { GUEST_ENQUIRY_TOKEN_PATTERN, guestEnquiryReference, type GuestEnquiryLink } from "@/lib/guest-enquiries";
import type { Enquiry, Property } from "@/lib/types";
import { GuestConversationLink } from "./guest-conversation-controls";
import { notifyHomeEnquiryChanged, rememberGuestConversation } from "@/lib/home-chat";

export function EnquiryForm(props: { property?: Property; kind?: Enquiry["kind"]; context?: string }) {
  const { user } = useSite();
  return <EnquiryFormBody key={user?.id || "guest"} {...props}/>;
}

function EnquiryFormBody({ property, kind="general", context="" }: { property?: Property; kind?: Enquiry["kind"]; context?: string }) {
  const { t, configured, content, enquiries, setEnquiries, language, user, accountTask }=useSite();
  const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [success,setSuccess]=useState(false);
  const [guest,setGuest]=useState<GuestEnquiryLink | null>(null);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(busy)return;setError("");setBusy(true);
    const form=new FormData(event.currentTarget);
    const input={name:String(form.get("name")||"").trim(),email:String(form.get("email")||"").trim(),phone:String(form.get("phone")||"").trim(),message:[context,String(form.get("message")||"").trim()].filter(Boolean).join("\n\n"),preferred_date:String(form.get("preferred_date")||"")||null,kind:property?"viewing":kind,property_id:property?.id||null,consent:form.get("consent")==="on",website:String(form.get("website")||"")};
    try {
      if (!input.email || (input.name && input.name.length<2) || (user && !input.name) || String(form.get("message")||"").trim().length<10 || !input.consent) throw new Error(t("Please check your email and details, enter a message of at least 10 characters, and confirm consent.","Vui lòng kiểm tra email và thông tin, nhập lời nhắn ít nhất 10 ký tự và đồng ý chính sách."));
      if(input.website)throw new Error("Couldn’t process this request.");
      if(configured) {
        const send = async (token?: string, signal?: AbortSignal) => {
          const response=await fetchWithDeadline("/api/enquiries",{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(input),signal});
          const data=await response.json() as {error?:string;guest?:GuestEnquiryLink};if(!response.ok)throw new Error(data.error||t("Please try again.","Vui lòng thử lại."));
          return data;
        };
        if (user) await accountTask(async (db, signal) => {
          const { data, error } = await db.auth.getSession();
          if (error || !data.session) throw new Error("Please sign in again before sending this request.");
          await send(data.session.access_token, signal);
        });
        else {
          const { guest: link } = await send();
          if (!link?.reference || !GUEST_ENQUIRY_TOKEN_PATTERN.test(link.token)) throw new Error(t("Your request was received, but the private link could not be confirmed. Please contact the team before sending again.","Đã nhận yêu cầu, nhưng chưa thể xác nhận liên kết riêng tư. Vui lòng liên hệ đội ngũ trước khi gửi lại."));
          setGuest(link);rememberGuestConversation(link);
        }
        if(user)notifyHomeEnquiryChanged();
      } else {
        const {website:_website,...data}=input;
        const id=crypto.randomUUID();
        setEnquiries([{...data,id,name:data.name||guestEnquiryReference(id),kind:data.kind as Enquiry["kind"],status:"new",notes:"",created_at:new Date().toISOString()},...enquiries]);
      }
      setSuccess(true);
    } catch(e) { setError(e instanceof Error?e.message:t("Couldn’t send your request.","Không thể gửi yêu cầu.")); } finally { setBusy(false); }
  }
  if(success)return <div className="form-success">
    <span><Check size={29}/></span>
    <h3 role="status">{configured?t("A good beginning.","Khởi đầu tốt đẹp."):t("Your preview request is saved.","Yêu cầu xem trước đã được lưu.")}</h3>
    <p>{guest?t("Your enquiry is in our inbox. Return through your private link to check for a reply.","Đội ngũ đã nhận yêu cầu. Hãy mở lại liên kết riêng tư để xem phản hồi."):configured?t("Your request is in our inbox. The team will contact you to confirm the details. Your viewing is confirmed only after we get in touch.","Đội ngũ đã nhận yêu cầu và sẽ liên hệ xác nhận chi tiết. Lịch xem nhà được xác nhận sau khi trao đổi."):t("This request is saved on this device only and has not been sent. For a real viewing, contact Gary Home directly.","Yêu cầu chỉ lưu trên thiết bị này và chưa được gửi. Để xem nhà thực tế, vui lòng liên hệ Gary Home.")}</p>
    {guest&&<GuestConversationLink guest={guest} open/>}
    <a className="button button-outline" href={`tel:${content.settings.contact_phone.replace(/\s/g,"")}`}><Phone size={16}/>{t("Call the team","Gọi đội ngũ")}</a>
    {user&&<Link className="text-link" href="/account">{t("Track this request in my account","Theo dõi yêu cầu trong tài khoản")}<ArrowUpRight size={15}/></Link>}
    <button type="button" className="text-link" onClick={()=>{setGuest(null);setSuccess(false);}}>{t("Send another request","Gửi yêu cầu khác")}</button>
  </div>;
  return <form className="enquiry-form" onSubmit={submit}>
    {!configured && <div className="form-info">{t("Preview mode: requests stay on this device. Call or email us to arrange a real viewing.","Chế độ xem trước: yêu cầu chỉ lưu trên thiết bị này. Gọi hoặc gửi email để đặt lịch thực tế.")}</div>}
    {configured&&!user&&<p className="form-info">{t("Enter your email to send an enquiry. You’ll receive a private link where you can read replies and send follow-up messages.","Nhập email để gửi yêu cầu. Bạn sẽ nhận được liên kết riêng tư để đọc phản hồi và gửi thêm lời nhắn.")}</p>}
    <div className="form-row">
      <label>{t("Your name","Họ và tên")}{!user&&<span className="field-optional">{t("optional","không bắt buộc")}</span>}<input name="name" defaultValue={typeof user?.user_metadata?.full_name==="string"?user.user_metadata.full_name:""} required={!!user} minLength={2} maxLength={120} autoComplete="name" placeholder={t("What should we call you?","Tên của bạn")}/></label>
      <label>{t("Email address","Địa chỉ email")}<input type="email" name="email" defaultValue={user?.email||""} required maxLength={254} autoComplete="email" placeholder="you@example.com"/></label>
    </div>
    <div className="form-row">
      <label>{t("Phone number","Số điện thoại")}<span className="field-optional">{t("optional","không bắt buộc")}</span><input name="phone" type="tel" maxLength={40} autoComplete="tel" placeholder="+84…"/></label>
      <label>{kind==="landlord"?t("Preferred contact date","Ngày muốn được liên hệ"):t("Preferred viewing date","Ngày muốn xem nhà")}<span className="field-optional">{t("optional","không bắt buộc")}</span><input name="preferred_date" type="date" min={new Date().toISOString().slice(0,10)}/></label>
    </div>
    <label>{context?t("Tell us about your plans","Chia sẻ kế hoạch của bạn"):t("Tell us about your property","Kể cho chúng tôi về nhà của bạn")}<textarea name="message" required minLength={10} maxLength={4000-(context?context.length+2:0)} rows={4} placeholder={context?t("Your requirements, budget, preferred timing and questions…","Nhu cầu, ngân sách, thời gian dự kiến và câu hỏi của bạn…"):kind==="landlord"?t("Property address, type, size, furniture, availability and your questions…","Địa chỉ, loại nhà, diện tích, nội thất, tình trạng cho thuê và câu hỏi của bạn…"):t("Your move-in date, your budget, your must-haves…","Ngày chuyển vào, ngân sách, tiện nghi bạn cần…")}/></label>
    <label className="honeypot" aria-hidden="true">Website<input name="website" tabIndex={-1} autoComplete="off"/></label>
    <label className="consent-label"><input type="checkbox" name="consent" required/><span>{t("I agree to Gary Home using my message and any details I provide to respond to this request. See our","Tôi đồng ý để Gary Home sử dụng lời nhắn và thông tin tôi cung cấp để phản hồi yêu cầu. Xem")} <Link href="/privacy" target="_blank">{t("privacy policy","chính sách bảo mật")}</Link>.</span></label>
    {error && <div className="form-error" role="alert">{studioText(error,language)}</div>}
    <button data-button-variant="confirm" className="button" disabled={busy} type="submit">{busy?t("Sending…","Đang gửi…"):configured?kind==="landlord"?t("Send property enquiry","Gửi thông tin bất động sản"):t(property?"Request a viewing":"Say hello",property?"Đặt lịch xem nhà":"Gửi lời chào"):t("Save preview request","Lưu yêu cầu xem trước")}<ArrowUpRight size={17}/></button>
    <p className="form-fineprint">{context?t("The team will contact you to discuss your requirements.","Đội ngũ sẽ liên hệ để trao đổi về nhu cầu của bạn."):kind==="landlord"?t("The team will contact you to discuss your property.","Đội ngũ sẽ liên hệ để trao đổi về bất động sản của bạn."):t("No commitment. Just a conversation about your next home.","Không ràng buộc. Chỉ là cuộc trò chuyện về ngôi nhà tiếp theo.")}</p>
  </form>;
}
