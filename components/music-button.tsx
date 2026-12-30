"use client";

import { useRef, useState } from "react";
import { useSite } from "./site-context";

// Stored only in R2, so Netlify never sends it. See "Music" in docs/site-assets-on-r2.md.
const SONG = "https://home-media.garyagency.com/music/mixkit-a-very-happy-christmas-897.mp3";

// The stroke rounds the corners of both shapes.
const PLAY = "M7.6 5.3v13.4L19.6 12z";
const PAUSE = "M6.8 5.3h2.4v13.4H6.8zM14.8 5.3h2.4v13.4h-2.4z";

/** The music button in the header of every public page. It plays a Christmas song, so it is one of the Xmas effects, and the header shows it only while they are on. Nothing downloads before the first press, and the song goes on while a visitor moves between pages. When the button goes, the browser stops the song. */
export function MusicButton() {
  const { t, notice } = useSite();
  const audio = useRef<HTMLAudioElement>(null);
  const [state, setState] = useState<"paused" | "loading" | "playing">("paused");
  const label = state === "paused" ? t("Play music", "Phát nhạc") : t("Pause music", "Tạm dừng nhạc");

  function toggle() {
    const song = audio.current;
    if (!song) return;
    // After a failed download, the browser plays the song only once it is loaded again. Loading also pauses it.
    if (song.error) song.load();
    if (song.paused) song.play().catch(() => { /* onError reports a failed download. */ });
    else song.pause();
  }

  return <>
    <audio ref={audio} src={SONG} preload="none"
      onPlay={() => setState("loading")} onWaiting={() => setState("loading")}
      onPlaying={() => setState("playing")} onPause={() => setState("paused")}
      onError={() => {
        setState("paused");
        notice(t("The music could not be loaded. Please try again.", "Không thể tải nhạc. Vui lòng thử lại."), "error");
      }}/>
    <button type="button" className="music-button" data-loading={state === "loading" || undefined} aria-label={label} title={label} onClick={toggle}>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round" aria-hidden="true">
        <path d={state === "paused" ? PLAY : PAUSE}/>
      </svg>
    </button>
  </>;
}
