export function localHour(at: number, timeZone: string): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(at));
}

/** The given time if it is inside local hours, otherwise the next time that is. */
export function nextAllowed(at: number, timeZone: string, hours: { start: number; end: number }): number {
  const step = 15 * 60_000;
  let t = at;
  for (let i = 0; i < 24 * 4 + 8; i++) {
    const h = localHour(t, timeZone);
    if (h >= hours.start && h < hours.end) return t;
    t = Math.floor(t / step) * step + step;
  }
  return t;
}
