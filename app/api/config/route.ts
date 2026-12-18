import { backendConfig } from "@/lib/server";
export async function GET() {
  const { url, key } = backendConfig();
  return Response.json({ url, publishableKey: key, configured: !!(url && key) }, { headers: { "Cache-Control": url && key ? "public, max-age=300, s-maxage=300" : "no-store" } });
}
