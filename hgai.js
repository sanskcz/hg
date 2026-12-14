export const meta = {
  id: "hgai",
  name: "黄果短剧",
  version: "1.0.0",
  protocol: 1,
  description: "hgai1.cc · 真人短剧 / AI 短剧 / 成人向短剧，含免费集",
  author: "local",
  mature: true,
  defaultHeaders: {
    Referer: "https://hgai1.cc/",
    "User-Agent":
      "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  },
  timeouts: { read: 25, playback: 40 },
  settings: [
    {
      key: "channel",
      type: "text",
      label: "渠道参数",
      default: "gh",
      description: "上游用于归因的渠道，一般不用改",
    },
    {
      key: "showMature",
      type: "switch",
      label: "显示成人分类",
      default: true,
    },
  ],
};

export default function (hg) {
  const BASE = "https://hgai1.cc";
  const ALPHA = "abcdefghjkmnpqrstuvwxyz23456789";

  function baseHeaders() {
    const ch = (hg.settings && hg.settings.get("channel")) || "gh";
    return {
      "X-App-Id": "drama",
      "X-Share-Channel": String(ch || "gh"),
      Referer: BASE + "/",
      Accept: "application/json",
    };
  }

  function newGuestId() {
    let s = "hg";
    for (let i = 0; i < 8; i++) {
      s += ALPHA[Math.floor(Math.random() * ALPHA.length)];
    }
    return s;
  }

  function guestPassword(id) {
    const src = "hg-drama|" + String(id) + "|v1";
    let h1 = 2166136261;
    let h2 = 2246822507;
    for (let i = 0; i < src.length; i++) {
      const c = src.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ c, 2654435761) >>> 0;
    }
    for (let i = 0; i < 3; i++) {
      h1 = Math.imul(h1 ^ (h2 >>> 13), 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (h1 >>> 11), 2654435761) >>> 0;
    }
    const hex = (n) => ("00000000" + n.toString(16)).slice(-8);
    return "hg" + hex(h1) + hex(h2);
  }

  async function ensureToken(ctx) {
    const cached = await hg.storage.get("token");
    if (cached) return cached;
    const id = newGuestId();
    const pw = guestPassword(id);
    const res = await hg.http.fetch({
      url: BASE + "/api/v1/quick-register",
      method: "POST",
      headers: baseHeaders(),
      responseType: "json",
      body: {
        json: {
          username: id,
          password: pw,
          nickname: "用户" + id.slice(-4),
          source: (hg.settings && hg.settings.get("channel")) || "gh",
        },
      },
      signal: ctx && ctx.signal,
    });
    const data = res.data && res.data.data;
    const token = data && (data.token || "");
    if (token) {
      await hg.storage.set("token", token);
      await hg.storage.set("guestId", id);
    }
    return token || "";
  }

  async function call(path, opts, ctx) {
    const o = opts || {};
    const headers = baseHeaders();
    if (o.auth) {
      const token = await ensureToken(ctx);
      if (token) headers["Authorization"] = "Bearer " + token;
    }
    const res = await hg.http.fetch({
      url: BASE + path,
      method: o.method || "GET",
      headers,
      responseType: "json",
      body: o.body,
      signal: ctx && ctx.signal,
    });
    const j = res.data;
    if (!j || typeof j.code !== "number" || j.code !== 0) {
      throw new Error((j && j.msg) || "上游返回异常");
    }
    return j.data || {};
  }

  function toItem(d) {
    if (!d || d.id == null) return null;
    const tags = [];
    if (d.category) tags.push(String(d.category).slice(0, 30));
    if (typeof d.tags === "string") {
      String(d.tags)
        .split(/[,，]/)
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 19)
        .forEach((x) => tags.push(x.slice(0, 30)));
    }
    const item = {
      id: String(d.id),
      title: String(d.title || "未命名").slice(0, 200),
      type: "short",
      cover: d.cover || undefined,
      description: d.description ? String(d.description).slice(0, 5000) : undefined,
      tags: tags.length ? tags : undefined,
      totalEpisodes: typeof d.total_episodes === "number" ? d.total_episodes : undefined,
      episodeCount: typeof d.total_episodes === "number" ? d.total_episodes : undefined,
      status: "finished",
      stats:
        typeof d.play_count === "number" && d.play_count > 0
          ? { plays: d.play_count }
          : undefined,
      badge: d.free_episodes > 0 ? "免费" + d.free_episodes : undefined,
      author: d.subtitle ? { id: "sub", name: String(d.subtitle) } : undefined,
    };
    if (d.updated_at) {
      const t = Date.parse(d.updated_at);
      if (!isNaN(t)) item.updatedAt = t;
    }
    return item;
  }

  function items(list) {
    return (list || []).map(toItem).filter(Boolean);
  }

  function qs(params) {
    const parts = [];
    for (const k in params) {
      if (params[k] === undefined || params[k] === null || params[k] === "") continue;
      parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(params[k]));
    }
    return parts.length ? "?" + parts.join("&") : "";
  }

  const PAGE = 24;

  return {
    home: {
      async getSections({ ctx }) {
        const out = [];
        let hot;
        try {
          hot = await call(
            "/api/v1/drama/list" + qs({ page_size: 18, page: 1, sort: "hot", seed: 1 }),
            {},
            ctx
          );
        } catch (e) {
          hot = {};
        }
        const hotItems = items(hot.list);
        if (hotItems.length) {
          out.push({
            id: "hot",
            title: "热门",
            layout: { type: "grid", columns: 3 },
            items: hotItems,
          });
        }
        const cats = hot.categories || [];
        const showMature =
          !hg.settings || hg.settings.get("showMature") !== false;
        const picked = cats
          .filter((c) => showMature || !/成人|熟女|NTR|禁忌|制服/.test(c.category))
          .slice(0, 8);
        for (const c of picked) {
          try {
            const sub = await call(
              "/api/v1/drama/list" +
                qs({ page_size: 12, page: 1, category: c.category, sort: "hot", seed: 3 }),
              {},
              ctx
            );
            const subItems = items(sub.list);
            if (subItems.length) {
              out.push({
                id: "cat:" + c.category,
                title: c.category + " · " + c.count,
                layout: { type: "row" },
                items: subItems,
              });
            }
          } catch (e) {
            /* 单个分区失败不影响整页 */
          }
        }
        return out;
      },
    },

    catalog: {
      async getCategories({ ctx }) {
        const data = await call("/api/v1/drama/list" + qs({ page_size: 1, page: 1 }), {}, ctx);
        const showMature =
          !hg.settings || hg.settings.get("showMature") !== false;
        return (data.categories || [])
          .filter((c) => showMature || !/成人|熟女|NTR|禁忌|制服/.test(c.category))
          .map((c) => ({ id: c.category, name: c.category + "（" + c.count + "）" }));
      },
      async list({ category, cursor }, ctx) {
        const page = cursor ? Math.max(1, parseInt(cursor, 10) || 1) : 1;
        const data = await call(
          "/api/v1/drama/list" +
            qs({ page_size: PAGE, page, category, sort: "hot", seed: 5 }),
          {},
          ctx
        );
        const list = items(data.list);
        const total = typeof data.total === "number" ? data.total : undefined;
        const hasMore = total != null ? page * PAGE < total : list.length >= PAGE;
        return { items: list, next: hasMore ? String(page + 1) : null, total };
      },
    },

    search: {
      async search({ query, cursor }, ctx) {
        if (!query) return { items: [], next: null };
        const page = cursor ? Math.max(1, parseInt(cursor, 10) || 1) : 1;
        const data = await call(
          "/api/v1/drama/list" +
            qs({ page_size: PAGE, page, keyword: query, sort: "hot", seed: 9 }),
          {},
          ctx
        );
        const list = items(data.list);
        const total = typeof data.total === "number" ? data.total : undefined;
        const hasMore = total != null ? page * PAGE < total : list.length >= PAGE;
        return { items: list, next: hasMore ? String(page + 1) : null, total };
      },
    },

    media: {
      async getDetail({ id }, ctx) {
        if (!id) throw new Error("缺少作品 ID");
        const data = await call("/api/v1/drama/detail/" + encodeURIComponent(String(id)), {}, ctx);
        const d = data.drama || {};
        const eps = data.episodes || [];
        const freeCount = typeof d.free_episodes === "number" ? d.free_episodes : 0;
        const base = toItem(d) || { id: String(id), title: "未命名", type: "short" };
        const episodes = eps.map((e, i) => {
          const idx = typeof e.index === "number" ? e.index : i + 1;
          const free = idx <= freeCount || e.free_preview === true || e.free === true;
          const ep = {
            id: String(e.id),
            index: idx,
            label: String(idx),
          };
          if (e.title) ep.title = String(e.title).slice(0, 200);
          if (!free) {
            ep.locked = true;
            ep.lockReason =
              typeof d.price_per_episode === "number"
                ? "需解锁（" + d.price_per_episode + " 积分/集）"
                : "需解锁";
          }
          return ep;
        });
        return Object.assign({}, base, {
          playlists: [
            {
              id: "main",
              label: "正片",
              kind: "main",
              episodes,
            },
          ],
        });
      },

      async resolvePlayback({ mediaId, episodeId }, ctx) {
        if (!episodeId) throw new Error("缺少分集 ID");
        const data = await call(
          "/api/v1/drama/episodes/" + encodeURIComponent(String(episodeId)) + "/play",
          { method: "POST", auth: true },
          ctx
        );
        if (data.locked) {
          throw new Error("这一集需要解锁后才能播放");
        }
        const url = data.play_url;
        if (!url) throw new Error("上游没有返回播放地址");
        return {
          streams: [
            {
              url,
              kind: "media",
              format: "hls",
              label: "自动",
              headers: {
                Referer: BASE + "/",
                "User-Agent":
                  "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
              },
            },
          ],
        };
      },
    },
  };
}
