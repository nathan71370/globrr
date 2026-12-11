/** At most `limit` calls per member over the last `windowMs`: answers whether this one may go ahead (and counts it if so). */
export function rateLimit(now: () => number, limit: number, windowMs: number) {
  const recent = new Map<number, number[]>();
  return (userId: number): boolean => {
    const t = now();
    const times = (recent.get(userId) ?? []).filter((x) => t - x < windowMs);
    const ok = times.length < limit;
    if (ok) times.push(t);
    recent.set(userId, times);
    if (recent.size > 1000) for (const [id, xs] of recent) if (xs.every((x) => t - x >= windowMs)) recent.delete(id);
    return ok;
  };
}
