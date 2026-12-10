export interface StringLightsProps {
  colors?: string[];
  count?: number;
  shape?: "c9" | "globe";
  bulbSize?: number;
  sag?: number;
  depth?: number;
  swing?: number;
  brightness?: number;
  glow?: number;
  twinkle?: boolean;
  wireColor?: string;
  intro?: boolean;
  theme?: "dark" | "light";
  className?: string;
}

export const STRING_LIGHTS_DEFAULTS = {
  colors: ["#ffb35c"],
  count: 14,
  shape: "c9",
  bulbSize: 30,
  sag: 0.45,
  depth: 0.5,
  swing: 0.6,
  brightness: 1,
  glow: 0.8,
  twinkle: true,
  wireColor: "#1d2a20",
  intro: true,
  theme: "dark",
  className: "",
} satisfies Required<StringLightsProps>;
