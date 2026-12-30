import { revalidateTag } from "next/cache";
import { PUBLISHED_FEEDBACK_TAG } from "@/lib/page-cache";
import { request } from "@/lib/requests";
import { staffRequest, StaffRequestError } from "@/lib/staff-server";

/** Studio calls this after publishing or removing a review, so visitors do not wait for the stored copies to run out. */
export async function POST(req: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    await request(signal => staffRequest(req, signal, "view"), 10000);
    revalidateTag(PUBLISHED_FEEDBACK_TAG, { expire: 0 });
    return new Response(null, { status: 204, headers });
  } catch (error) {
    return Response.json({ error: "unavailable" }, { status: error instanceof StaffRequestError ? error.status : 503, headers });
  }
}
