import type { ImgHTMLAttributes } from "react";
import { publicPropertyImageSource } from "@/lib/optimized-property-images";
import { assetSrcSet, assetUrl } from "@/lib/asset-origin";
import bundledVariants from "../data/bundled-image-variants.json";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "width" | "height" | "alt"> & {
  src: string; alt: string; width: number; height: number; unoptimized?: boolean;
};

const variants: Record<string, { url: string; width: number }[] | undefined> = bundledVariants;

// Use prebuilt variants for bundled images and original Storage URLs for CMS
// photos. All image bytes are delivered without a runtime image transformation.
export function ContentImage({src, width, height, alt, decoding = "async", unoptimized, ...props}: Props) {
  const sources = !unoptimized && !props.srcSet ? variants[src] : undefined;
  const selected = sources?.find(item => item.width >= width) ?? sources?.at(-1);
  const attributes = {...props, ...(sources ? {
    srcSet: sources.map(item => `${assetUrl(item.url)} ${item.width}w`).join(", "),
    sizes: props.sizes ?? `${width}px`,
  } : props.srcSet ? { srcSet: assetSrcSet(props.srcSet) } : {}), src:selected ? assetUrl(selected.url) : publicPropertyImageSource(src), width, height, decoding};
  // eslint-disable-next-line @next/next/no-img-element -- Use direct delivery and prebuilt source sets.
  return <img {...attributes} alt={alt}/>;
}
