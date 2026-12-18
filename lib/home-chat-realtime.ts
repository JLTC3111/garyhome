import type { SupabaseClient, RealtimeChannel } from "@supabase/supabase-js";

type ChatEvent = "changed" | "availability" | "queue";
type Listener = { event: (event: ChatEvent) => void; connection: (connected: boolean) => void };
type Entry = { listeners: Set<Listener>; channel: RealtimeChannel | null; connected: boolean; ready: Promise<void>; closing?: Promise<unknown> };
const registry = new WeakMap<SupabaseClient, Map<string, Entry>>();

// Share a channel between the notification badge and an open conversation.
// Broadcast payloads are deliberately ignored; every read is authorized anew.
export function listenHomeChat(client: SupabaseClient | null, topic: string, listener: Listener) {
  if (!client || typeof client.channel !== "function") { listener.connection(false); return () => {}; }
  let topics = registry.get(client);
  if (!topics) { topics = new Map(); registry.set(client, topics); }
  let entry = topics.get(topic);
  if (!entry || entry.closing) {
    const previous = entry?.closing;
    const current: Entry = { listeners: new Set(), channel: null, connected: false, ready: Promise.resolve() };
    topics.set(topic, current); entry = current;
    current.ready = Promise.resolve(previous).then(() => {
      if (current.closing || !current.listeners.size) return;
      try {
        const channel = client.channel(topic, { config: { broadcast: { self: false } } });
        current.channel = channel;
        for (const event of ["changed", "availability", "queue"] as const) channel.on("broadcast", { event }, () => {
          if (current.channel === channel && !current.closing) for (const item of current.listeners) item.event(event);
        });
        channel.subscribe(status => {
          if (current.channel !== channel || current.closing) return;
          current.connected = status === "SUBSCRIBED";
          for (const item of current.listeners) item.connection(current.connected);
        });
      } catch { for (const item of current.listeners) item.connection(false); }
    });
  }
  const current = entry;
  current.listeners.add(listener);
  if (current.connected) queueMicrotask(() => { if (current.listeners.has(listener)) listener.connection(true); });
  return () => {
    current.listeners.delete(listener);
    if (current.listeners.size || current.closing) return;
    current.closing = current.ready.then(() => current.channel ? client.removeChannel(current.channel) : undefined)
      .catch(() => {}).finally(() => { if (topics.get(topic) === current) topics.delete(topic); });
  };
}
