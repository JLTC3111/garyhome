import { z } from "zod";

export const staffEmail = z.string().trim().toLowerCase().email().max(254)
  .refine(email => email.indexOf("@") <= 64);
export const staffName = z.string().trim().min(2).max(120);
