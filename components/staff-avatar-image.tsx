"use client";

import {useState, type ReactNode} from "react";
import {useStaffAvatarUrl} from "@/lib/staff-avatar-url";
import {useSite} from "./site-context";

export function AvatarImage({url, fallback}: {url: string; fallback: ReactNode}) {
  const [failed, setFailed] = useState("");
  return url && url !== failed
    ? <img src={url} alt="" decoding="async" onError={() => setFailed(url)}/>
    : fallback;
}

export function StaffAvatarImage({path, bucket, fallback}: {path?: string; bucket?: string | null; fallback: ReactNode}) {
  const {client, user} = useSite();
  const url = useStaffAvatarUrl(client, user?.id, path, bucket);
  return <AvatarImage key={url} url={url} fallback={fallback}/>;
}
