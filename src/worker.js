// Cloudflare Worker: files in public/ are served directly, this handles /api/.
import { feeds } from "./feeds.js";

const json = (body, status = 200, maxAge = 0) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": maxAge ? `public, max-age=${maxAge}` : "no-store" },
});

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/feeds") {
      return json(feeds(env).map(({ id, source }) => ({ id, source })), 200, 300);
    }
    const id = url.pathname.match(/^\/api\/cameras\/([a-z0-9-]+)$/)?.[1];
    const feed = id && feeds(env).find((f) => f.id === id);
    if (!feed) return json({ error: "Not found" }, 404);

    const key = new Request(`${url.origin}/api/cameras/${feed.id}`);
    const hit = await caches.default.match(key);
    if (hit) return hit;
    try {
      const cameras = (await feed.load())
        .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lon) && (c.image || c.embed))
        .map((c) => ({ ...c, source: feed.source }));
      const res = json(cameras, 200, 600);
      ctx.waitUntil(caches.default.put(key, res.clone()));
      return res;
    } catch (err) {
      console.error(`${feed.id}: ${err.message}`);
      return json({ error: "Feed unavailable" }, 502);
    }
  },
};
