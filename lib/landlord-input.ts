// Kept apart from lib/landlords so that opening the landlord page does not download zod.
import { z } from "zod";
import { LANDLORD_MAX_FILE,LANDLORD_MAX_FILES,LANDLORD_MAX_TOTAL } from "./landlords.ts";

export const landlordFileInput=z.object({name:z.string().trim().min(1).max(160),type:z.enum(["image/jpeg","image/png","image/webp","image/avif","application/pdf"]),size:z.number().int().positive().max(LANDLORD_MAX_FILE)});
export const landlordManifest=z.array(landlordFileInput).max(LANDLORD_MAX_FILES).refine(files=>files.reduce((sum,file)=>sum+file.size,0)<=LANDLORD_MAX_TOTAL);
export const landlordDetails=z.object({
 owner_name:z.string().trim().min(2).max(120),email:z.string().trim().toLowerCase().email().max(254),phone:z.string().trim().max(40).default(""),
 address:z.string().trim().min(5).max(300),district_slug:z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(100).nullable(),
 property_type:z.enum(["Apartment","Villa/Duplex","Office & Restaurant","Vinhomes"]),bedrooms:z.number().int().min(0).max(50),bathrooms:z.number().int().min(0).max(50).nullable(),
 area_sqm:z.number().positive().max(99999999).nullable(),expected_rent:z.number().min(0).max(999999999999).nullable(),currency:z.literal("USD"),
 message:z.string().trim().min(10).max(4000),consent:z.literal(true),website:z.literal("").optional()
});
export const landlordPrepare=z.object({action:z.literal("prepare"),files:landlordManifest,website:z.literal("").optional()});
export const landlordFinalise=z.object({action:z.literal("finalize"),permit:z.string().min(10).max(16000),details:landlordDetails});
