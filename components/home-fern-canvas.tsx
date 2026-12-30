"use client";

// Separate from the snow on purpose. The header loads the frost and the homepage loads the snow, so one shared file would be sent twice.
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useHomeAppearance } from "./public-theme-provider";
import { mountFernFrost } from "./home-fern-frost";

export function HomeFernFrost() {
  const { resolved } = useHomeAppearance();
  const top = useRef<HTMLCanvasElement>(null);
  const bottom = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<ReturnType<typeof mountFernFrost>>(undefined);
  useEffect(() => {
    if (!bottom.current) return;
    const frost = mountFernFrost(top.current, bottom.current, "light");
    renderer.current = frost;
    return () => {
      renderer.current = undefined;
      frost.destroy();
    };
  }, []);
  useEffect(() => { renderer.current?.theme(resolved); }, [resolved]);
  return <>
    <canvas ref={top} className="home-fern-frost" data-edge="upper" aria-hidden="true"/>
    {/* Escape the sticky header's backdrop filter and stacking context. */}
    {createPortal(
      <canvas ref={bottom} className="home-fern-frost" data-edge="lower" aria-hidden="true"/>,
      document.body,
    )}
  </>;
}
