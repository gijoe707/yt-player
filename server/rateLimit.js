/** Fixed-window counter held in memory only, so no IP address reaches the disk. */
export function createLimiter(max, windowMs, now = Date.now) {
  const hits = new Map();
  return (key) => {
    const t = now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= t) hits.delete(k);
    let entry = hits.get(key);
    if (!entry || entry.until <= t) hits.set(key, (entry = { count: 0, until: t + windowMs }));
    entry.count += 1;
    return entry.count > max ? Math.ceil((entry.until - t) / 1000) : 0;
  };
}

/** One IPv6 customer usually holds a whole /64, so count that as one address. */
export function ipKey(ip = '') {
  if (!ip.includes(':') || ip.startsWith('::ffff:')) return ip.replace('::ffff:', '');
  const [head, tail] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return full.slice(0, 4).join(':');
}
