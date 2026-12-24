"use client";

import { useEffect, useState } from "react";
import { Foldout } from "./foldout";
import { useSite } from "./site-context";
import type { Language } from "@/lib/types";

const RED = "#b3122a", GOLD = "#e3b23c", CREAM = "#fff8ea", INK = "#243c31";
const PANEL = 600, HEIGHT = 1000, SERIF = "Newsreader, Georgia, serif", SANS = "'Be Vietnam Pro', Arial, sans-serif";
// Text stays inside its own panel so neither crease cuts through a word.
const COPY = {
  en: { cover: ["A gift", "for you"], left: ["With warm", "wishes"], offer: [["30%", 260], ["OFF", 170]], right: ["our", "service fee"] },
  vi: { cover: ["Quà tặng", "dành cho bạn"], left: ["Gửi bạn lời", "chúc ấm áp"], offer: [["GIẢM", 170], ["30%", 260]], right: ["phí", "dịch vụ"] },
} as const satisfies Record<Language, unknown>;

function surface(width: number, color: string) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d")!;
  context.fillStyle = color;
  context.fillRect(0, 0, width, HEIGHT);
  context.textAlign = "center";
  context.textBaseline = "middle";
  return { canvas, context };
}
function write(context: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string, font = SERIF, style = "600") {
  context.font = `${style} ${size}px ${font}`;
  const fitted = Math.min(size, size * (PANEL - 110) / context.measureText(text).width);
  context.font = `${style} ${fitted}px ${font}`;
  context.fillStyle = color;
  context.fillText(text, x, y);
}
function bow(context: CanvasRenderingContext2D, x: number, y: number, size: number, color: string) {
  context.save();
  context.translate(x, y);
  context.scale(size, size);
  context.strokeStyle = context.fillStyle = color;
  context.lineWidth = 0.16;
  context.lineCap = context.lineJoin = "round";
  for (const side of [-1, 1]) {
    context.beginPath();
    context.moveTo(0, 0);
    context.bezierCurveTo(side * 0.4, -0.75, side * 1.25, -0.7, side * 1.1, -0.1);
    context.bezierCurveTo(side, 0.25, side * 0.4, 0.15, 0, 0);
    context.moveTo(0, 0);
    context.quadraticCurveTo(side * 0.25, 0.5, side * 0.65, 0.8);
    context.stroke();
  }
  context.beginPath();
  context.arc(0, 0, 0.2, 0, Math.PI * 2);
  context.fill();
  context.restore();
}

function draw(language: Language) {
  const copy = COPY[language], inside = surface(PANEL * 3, CREAM), front = surface(PANEL, RED);
  const print = inside.context, cover = front.context;
  print.fillStyle = RED;
  print.fillRect(PANEL, 0, PANEL, HEIGHT);
  print.strokeStyle = GOLD;
  print.lineWidth = 5;
  for (const panel of [0, 1, 2]) print.strokeRect(PANEL * panel + 32, 32, PANEL - 64, HEIGHT - 64);
  bow(print, PANEL / 2, 330, 105, GOLD);
  copy.left.forEach((line, index) => write(print, line, PANEL / 2, 560 + index * 96, 82, RED, SERIF, "italic 500"));
  const [first, second] = copy.offer;
  write(print, first[0], PANEL * 1.5, language === "vi" ? 370 : 410, first[1], CREAM);
  write(print, second[0], PANEL * 1.5, language === "vi" ? 590 : 620, second[1], CREAM);
  copy.right.forEach((line, index) => write(print, line, PANEL * 2.5, 400 + index * 112, 96, INK));
  print.fillStyle = GOLD;
  print.fillRect(PANEL * 2.5 - 60, 610, 120, 5);
  write(print, "GARY HOME", PANEL * 2.5, 690, 42, RED, SANS);

  cover.fillStyle = GOLD;
  cover.fillRect(PANEL / 2 - 34, 0, 68, 560);
  cover.fillRect(0, 316, PANEL, 68);
  bow(cover, PANEL / 2, 350, 150, CREAM);
  cover.fillStyle = RED;
  cover.fillRect(0, 560, PANEL, HEIGHT - 560);
  copy.cover.forEach((line, index) => write(cover, line, PANEL / 2, 670 + index * 100, 88, CREAM, SERIF, "italic 500"));
  write(cover, "GARY HOME", PANEL / 2, 910, 34, GOLD, SANS);
  return { language, image: inside.canvas, cover: front.canvas };
}

/** The 30% offer as a card that unfolds once the gift has opened. */
export default function GiftFoldout({ onUnavailable }: { onUnavailable: () => void }) {
  const { t, language } = useSite();
  const [art, setArt] = useState<ReturnType<typeof draw> | null>(null);
  useEffect(() => {
    let active = true;
    const text = Object.values(COPY[language]).flat(2).join("");
    // Canvas text does not wait for web fonts. Draw with the fallbacks if they fail or stall.
    const fonts = Promise.allSettled([`600 90px Newsreader`, `italic 500 90px Newsreader`, `600 40px "Be Vietnam Pro"`].map(font => document.fonts.load(font, text)));
    void Promise.race([fonts, new Promise(resolve => setTimeout(resolve, 1500))]).then(() => { if (active) setArt(draw(language)); });
    return () => { active = false; };
  }, [language]);
  return art && <Foldout image={art.image} cover={art.cover} introDelay={1700} onUnavailable={onUnavailable} label={t("30% off card. Fold or unfold.", "Thiệp giảm 30%. Gấp hoặc mở thiệp.")}/>;
}
