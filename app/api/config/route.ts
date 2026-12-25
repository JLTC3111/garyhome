import { publicBackend } from "@/lib/public-backend";
export async function GET() {
  const backend = publicBackend();
  return Response.json(backend,
    { headers: { "Cache-Control": backend.configured && !backend.listingPhotoStorage ? "public, max-age=300, s-maxage=300" : "no-store" } });
}
