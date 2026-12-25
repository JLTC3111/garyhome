// Used on the server only. The forms import lib/submissions, so visitors do not download zod.
import { z } from "zod";

const permission = { consent:z.literal(true), website:z.string().max(0).optional() };
const email = z.string().trim().email().max(254);
const contact = { name:z.string().trim().min(2).max(120), email, ...permission };
const review=z.object({
 kind:z.literal("review").default("review"), ...contact, rating:z.number().int().min(1).max(5), message:z.string().trim().min(10).max(4000),
 property_id:z.string().uuid().nullable().default(null), publish_consent:z.boolean().default(false),
});
// The page and device only help the team find a bug, so an unusual value is left out instead of refused.
const note=z.object({
 kind:z.enum(["bug","idea"]), ...permission, email:z.literal("").or(email).default(""), message:z.string().trim().min(10).max(2000),
 page:z.string().max(300).regex(/^\/(?![/\\])[^?#\s\\]*$/).catch(""), device:z.string().trim().max(400).catch(""),
});
export const feedbackInput=z.union([note,review]);
export const assistanceInput=z.object({
 ...contact, property_id:z.string().uuid(), phone:z.string().trim().max(40).default(""),
 helper_name:z.string().trim().min(2).max(160),
 channel:z.enum(["in_person","phone","zalo","whatsapp","email","website","referral","other"]),
 helped_where:z.string().trim().min(2).max(300),
 helped_on:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
 helped_time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null),
 notes:z.string().trim().max(2000).default(""),
});
