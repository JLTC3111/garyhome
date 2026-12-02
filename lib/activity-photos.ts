import variants from "../data/activity-photo-variants.json" with { type: "json" };
import { assetPath } from "./content-assets.ts";

type Photo = {src: string; width: number; height: number; unoptimized: boolean};
type ActivityPhoto = {thumbnail: Photo; display: Photo; original?: Photo};

const photos: Record<string, ActivityPhoto> = variants;
const byDisplay = new Map(Object.values(photos).map(photo => [photo.display.src, photo]));

export function activityPhoto(source: string): ActivityPhoto | undefined {
  const path = assetPath(source);
  return photos[path] ?? byDisplay.get(path);
}
