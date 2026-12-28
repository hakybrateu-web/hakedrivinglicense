import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Proxy for REAL TikTok profile pictures (taken from the JOIN event payload).
 * TikTok's CDN blocks hot-linking/CORS from other origins, so the server fetches the exact URL
 * from the event and serves it from our origin. Host allow-list prevents SSRF abuse.
 */
const ALLOWED = /(^|\.)(tiktokcdn|tiktokcdn-us|tiktokcdn-eu|ibyteimg|byteimg|ibytedtos|tiktok|tiktokv|muscdn|bytecdn|byteoversea|pstatp|douyinpic|ttwstatic)\.(com|net|us|eu|cn)$/i;

interface CacheEntry {
  buf: ArrayBuffer;
  type: string;
  at: number;
}
const g = globalThis as unknown as { __avatarCache?: Map<string, CacheEntry> };
const cache = g.__avatarCache ?? (g.__avatarCache = new Map());
const MAX_ENTRIES = 1500;

export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("u");
  if (!raw) return new NextResponse("missing u", { status: 400 });
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return new NextResponse("bad url", { status: 400 });
  }
  if (target.protocol !== "https:" || !ALLOWED.test(target.hostname)) {
    return new NextResponse("host not allowed", { status: 403 });
  }
  const hit = cache.get(raw);
  if (hit && Date.now() - hit.at < 6 * 3600 * 1000) {
    return new NextResponse(hit.buf, { headers: { "Content-Type": hit.type, "Cache-Control": "public, max-age=3600" } });
  }
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 9000);
    const r = await fetch(target, {
      signal: ctrl.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36",
        Referer: "https://www.tiktok.com/",
        Accept: "image/avif,image/webp,image/*,*/*;q=0.8",
      },
    });
    clearTimeout(t);
    if (!r.ok) return new NextResponse("upstream " + r.status, { status: 502 });
    const type = r.headers.get("content-type") ?? "image/jpeg";
    if (!type.startsWith("image/")) return new NextResponse("not an image", { status: 502 });
    const buf = await r.arrayBuffer();
    if (buf.byteLength > 2_000_000) return new NextResponse("too large", { status: 502 });
    if (cache.size >= MAX_ENTRIES) {
      const first = cache.keys().next().value;
      if (first) cache.delete(first);
    }
    cache.set(raw, { buf, type, at: Date.now() });
    return new NextResponse(buf, { headers: { "Content-Type": type, "Cache-Control": "public, max-age=3600" } });
  } catch {
    return new NextResponse("fetch failed", { status: 502 });
  }
}
