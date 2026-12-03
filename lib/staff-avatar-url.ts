"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useMemo, useState } from "react";

export function useStaffAvatarUrl(client: SupabaseClient | null, viewerId?: string, path?: string, bucket?: string | null) {
  const managed = useMemo(() => client && viewerId && path && bucket === "gary-home-profile-photos"
    ? { client, path } : null, [client, viewerId, path, bucket]);
  const [downloaded, setDownloaded] = useState<{ source: typeof managed; url: string }>();

  useEffect(() => {
    if (!managed) return;
    let active = true;
    let url = "";
    void managed.client.storage.from("gary-home-profile-photos").download(managed.path).then(({ data, error }) => {
      if (!active || error || !data?.size) return;
      url = URL.createObjectURL(data);
      setDownloaded({ source: managed, url });
    }).catch(() => {});
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [managed]);

  if (!client || !viewerId || !path) return "";
  if (managed) return downloaded?.source === managed ? downloaded.url : "";
  if (!bucket || bucket === "staff-avatars") return client.storage.from("staff-avatars").getPublicUrl(path).data.publicUrl;
  return "";
}
