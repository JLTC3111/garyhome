import { sharedCopy } from "@/lib/page-cache";
import { publicContentPath } from "@/lib/public-content";
import { loadContent } from "@/lib/server";

// The public content a page embeds when it loads, for visitors who move to it from another
// page. It comes from the copy the whole site shares. Reading it in the browser instead
// downloads every listing from Supabase again for each visitor.
export async function GET(_request: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const path = "/" + ((await params).path ?? []).join("/"), headers = { "X-Content-Type-Options": "nosniff" };
  // The sitemap needs every complete listing and is not a page.
  if (path === "/sitemap.xml" || publicContentPath(path) !== path) {
    return Response.json({ error: "Not found." }, { status: 404, headers: { ...headers, "Cache-Control": "no-store" } });
  }
  const { content, configured, error } = await loadContent(path);
  if (!configured || error) {
    return Response.json({ error: "Content is temporarily unavailable." }, { status: 503, headers: { ...headers, "Cache-Control": "no-store" } });
  }
  return Response.json({ content }, { headers: { ...headers, ...sharedCopy } });
}
