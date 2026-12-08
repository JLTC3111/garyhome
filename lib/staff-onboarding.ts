import { z } from "zod";

export const staffEmail = z.string().trim().toLowerCase().email().max(254)
  .refine(email => email.indexOf("@") <= 64);
export const staffName = z.string().trim().min(2).max(120);
export const homeStaffRole = z.enum(["admin", "manager", "editor"]);

export type HomeStaffRole = z.infer<typeof homeStaffRole>;
export type InvitationStatus = "awaiting_verification" | "sent" | "expired" | "accepted" | "revoked" | "send_failed" | "verified";
export type HomeStaffInvitation = {
  id: string;
  email: string;
  full_name: string;
  role: HomeStaffRole;
  status: InvitationStatus;
  verified: boolean;
  created_at: string;
  expires_at: string;
  last_sent_at: string | null;
  retry_at: string | null;
};
export type InvitationResult = {
  state: "new" | "unverified" | "verified" | "member" | "record" | "closed" | "expired" | "identity_changed" |
    "authority_changed" | "missing" | "cooldown" | "renewed" | "sent" | "send_failed";
  invitation?: HomeStaffInvitation | null;
  retry_at?: string;
  last_sent_at?: string | null;
  error?: string;
};
export type RecipientInvitation = {state:"ready";id:string;role:HomeStaffRole;needs_password:boolean}
  | {state:"accepted";role:HomeStaffRole}
  | {state:"revoked"|"expired"|"authority_changed"|"member"|"ended"};
