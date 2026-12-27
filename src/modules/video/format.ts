export function formatTime(seconds: number, withHours = seconds >= 3600): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return withHours ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export function formatDelay(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  return `${ms > 0 ? "+" : ""}${ms} ms`;
}

export function formatSpeed(speed: number): string {
  return `${Number(speed.toFixed(2)).toString().replace(".", ",")}×`;
}
