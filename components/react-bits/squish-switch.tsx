"use client";

// Adapted from the React Bits Squish Switch interaction. See THIRD_PARTY_NOTICES.md.
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useMotionPreference } from "../use-motion-preference";

type SquishSwitchProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  offLabel?: string;
  onLabel?: string;
  className?: string;
  title?: string;
  disabled?: boolean;
  trackColor?: string;
  trackOnColor?: string;
  width?: number;
  height?: number;
  radius?: number;
  speed?: number;
  stretch?: number;
  hoverScale?: number;
  colorDuration?: number;
};

export default function SquishSwitch({
  checked, onChange, label, offLabel = "EN", onLabel = "VN", className = "", title,
  disabled = false, trackColor, trackOnColor,
  width = 76, height = 38, radius = 19, speed = 50, stretch = 36,
  hoverScale = 1.035, colorDuration = 260,
}: SquishSwitchProps) {
  const reduced = useMotionPreference();
  const [interacted, setInteracted] = useState(false);
  const blobRef = useRef<HTMLSpanElement>(null);
  const previous = useRef(checked);
  const active = interacted && !reduced && !disabled;
  const travel = Math.max(0, width - height);
  const elongation = Math.min(0.35, Math.max(0, stretch) / 180 * Math.max(1, travel / 30));

  useLayoutEffect(() => {
    const blob = blobRef.current;
    if (!blob) return;
    const moved = previous.current !== checked;
    previous.current = checked;
    if (!active || !moved) {
      delete blob.dataset.squishDirection;
      return;
    }
    // Read the current deformation before switching to the next set of keyframes.
    blob.style.setProperty("--switch-squish-from", getComputedStyle(blob).transform);
    blob.dataset.squishDirection = checked ? "on" : "off";
  }, [active, checked]);

  const change = (value: boolean) => {
    if (disabled || value === checked) return;
    setInteracted(!reduced);
    onChange(value);
  };
  const style = {
    "--switch-width": `${width}px`, "--switch-height": `${height}px`,
    "--switch-radius": `${Math.min(radius, height / 2)}px`,
    "--switch-travel": `${travel}px`,
    "--switch-track": trackColor, "--switch-track-on": trackOnColor,
    "--switch-duration": `${Math.round(560 - Math.min(100, Math.max(0, speed)) * 3.6)}ms`,
    "--switch-color-duration": `${Math.max(0, colorDuration)}ms`,
    "--switch-stretch": 1 + elongation, "--switch-flatten": 1 - elongation * 0.42,
    "--switch-hover-scale": hoverScale,
  } as CSSProperties;
  return <button type="button" role="switch" aria-checked={checked} aria-label={label}
    title={title} disabled={disabled} className={className} style={style}
    data-squish-switch="" data-squish-active={active}
    data-reduced-motion={reduced}
    onClick={() => change(!checked)} onKeyDown={event => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault(); change(event.key === "ArrowRight");
      }
    }}>
    <span className="squish-switch-track" aria-hidden="true">
      <span className="squish-switch-options">
        <span className={!checked ? "squish-switch-current" : undefined}>{offLabel}</span>
        <span className={checked ? "squish-switch-current" : undefined}>{onLabel}</span>
      </span>
      <span className="squish-switch-thumb">
        <span className="squish-switch-blob" ref={blobRef} onAnimationEnd={event => {
          if (event.animationName === `squish-switch-${event.currentTarget.dataset.squishDirection}`) setInteracted(false);
        }}/>
      </span>
    </span>
  </button>;
}
