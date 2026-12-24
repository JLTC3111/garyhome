"use client";

// Launch burst adapted from the Sling Button source. See THIRD_PARTY_NOTICES.md.
import { useEffect, useState, type CSSProperties } from "react";
import { ArrowUp } from "lucide-react";
import { useMotionPreference } from "../use-motion-preference";

const BURST_MS = 700;
// Up and to the left: the button sits in the bottom-right corner of a scrolling chat window.
const DOTS = [[-26, -62, 1], [-48, -46, .7], [-12, -50, .55], [-60, -30, .5], [-36, -74, .45], [-20, -36, .8], [-52, -62, .4], [-4, -66, .5]] as const;

/** Decorative. Plays once each time `count` rises; it never sends or handles input. */
export function SlingBurst({ count }: { count: number }) {
  const reduced = useMotionPreference();
  const [finished, setFinished] = useState(count);
  useEffect(() => {
    if (finished === count) return;
    // Remove it by time: hiding and reopening the chat would otherwise replay the CSS animation.
    const timer = setTimeout(() => setFinished(count), BURST_MS);
    return () => clearTimeout(timer);
  }, [count, finished]);
  if (reduced || finished === count) return null;
  return <span key={count} className="sling-burst" aria-hidden="true">
    <ArrowUp className="sling-burst-arrow" size={20}/>
    {DOTS.map(([x, y, scale], index) => <i key={index} style={{ "--sling-x": `${x}px`, "--sling-y": `${y}px`, "--sling-scale": scale, animationDelay: `${index * 14}ms` } as CSSProperties}/>)}
  </span>;
}
