export function compactUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  try {
    const parsed = new URL(value);
    const path = parsed.pathname.replace(/\/+$/, "");
    if (!path || path === "/") return parsed.host;
    if (path.length <= 16) return `${parsed.host}${path}`;
    const segments = path.split("/").filter(Boolean);
    const last = segments[segments.length - 1] ?? "";
    const tail = last.length > 4 ? last.slice(-4) : "";
    const prefix = segments.length > 1 ? `/${segments[0]}` : "";
    return `${parsed.host}${prefix}/…${tail}`;
  } catch {
    if (value.length <= 36) return value;
    return `${value.slice(0, 28)}…${value.slice(-4)}`;
  }
}

export function formatDate(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "未知";
  const date = new Date(seconds * 1000);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MiB`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(area);
  return ok;
}
