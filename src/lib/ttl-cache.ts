/**
 * Tiny in-isolate TTL cache (audit M-8). Per-isolate only — it just absorbs
 * bursts of identical reads so they don't all hit Turso / RPC.
 */
export class TtlCache<V> {
  private map = new Map<string, { at: number; value: Promise<V> }>();
  constructor(private ttlMs: number, private maxEntries = 500) {}

  get(key: string, load: () => Promise<V>, now = Date.now()): Promise<V> {
    const hit = this.map.get(key);
    if (hit && now - hit.at < this.ttlMs) return hit.value;
    const value = load();
    this.map.set(key, { at: now, value });
    value.catch(() => {
      if (this.map.get(key)?.value === value) this.map.delete(key);
    });
    if (this.map.size > this.maxEntries) {
      const first = this.map.keys().next().value;
      if (first !== undefined) this.map.delete(first);
    }
    return value;
  }
}
