import type { Metadata } from "next";
import { GuestEnquiryPage } from "@/components/guest-enquiry-page";

export const metadata: Metadata = {
  title: "Private enquiry | Gary Home",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function Page() { return <GuestEnquiryPage/>; }
