import type { Film } from "@/lib/types";
import { getAccessToken } from "@/lib/auth-client";

/** 詳情頁使用的電影資料 */
export type DetailFilm = {
  id: string;
  title: string;
  original_title?: string | null;
  year?: number | null;
  poster_path?: string | null;
  overview?: string | null;
  director?: string | null;
  country?: string | null;
  added_by?: string | null;
  added_by_nickname?: string | null;
  runtime?: number | null;
};

export type Rating = {
  id: string;
  film_id: string;
  user_id: string;
  score: number;
  review?: string | null;
  nickname?: string;
  is_mine?: boolean;
  created_at?: string;
};

export type DetailPayload = {
  film: DetailFilm;
  ratings: Rating[];
  average: number | null;
  count: number;
  is_favorite: boolean;
};

/**
 * 列表页电影缓存，路由切换时保留。
 *
 * 这一份就是「首页的唯一数据源」：
 * - 首页 / 详情页 / 个人主页之间来回切换时，首页直接从内存读，秒开；
 * - 只有超过 TTL 才在后台静默刷新，不再每次都走一遍鉴权 + 网络。
 */
export const FILMS_CACHE_TTL_MS = 60_000;

export const filmsStore: {
  list: Film[];
  updatedAt: number;
  /** 同一时间只允许一个 /api/films 请求 */
  request: Promise<Film[]> | null;
} = {
  list: [],
  updatedAt: 0,
  request: null,
};

/** 詳情頁快取：filmId -> 完整詳情 */
export const detailCache = new Map<string, DetailPayload>();

/** 同一部电影正在进行的详情请求（预取与正式加载共用，避免重复请求） */
export const detailInflight = new Map<string, Promise<DetailPayload>>();

function isFresh(updatedAt: number, ttl: number) {
  return updatedAt > 0 && Date.now() - updatedAt < ttl;
}

export function filmsAreFresh(ttl = FILMS_CACHE_TTL_MS) {
  return filmsStore.list.length > 0 && isFresh(filmsStore.updatedAt, ttl);
}

/**
 * 拉取电影列表（带并发去重）。
 * 返回共享的 filmsStore.list。
 */
export async function loadFilms(options?: {
  force?: boolean;
  ttl?: number;
}): Promise<Film[]> {
  const ttl = options?.ttl ?? FILMS_CACHE_TTL_MS;

  if (!options?.force && filmsAreFresh(ttl)) {
    return filmsStore.list;
  }

  if (filmsStore.request) {
    return filmsStore.request;
  }

  const task = (async () => {
    const token = await getAccessToken();

    const response = await fetch("/api/films", {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      cache: "no-store",
    });

    if (response.status === 401 || response.status === 403) {
      const error = new Error("UNAUTHORIZED") as Error & { code?: string };
      error.code = "UNAUTHORIZED";
      throw error;
    }

    if (!response.ok) {
      throw new Error("电影库加载失败");
    }

    const payload = (await response.json()) as { films?: Film[] };

    filmsStore.list = payload.films ?? [];
    filmsStore.updatedAt = Date.now();

    return filmsStore.list;
  })();

  filmsStore.request = task;

  try {
    return await task;
  } finally {
    if (filmsStore.request === task) {
      filmsStore.request = null;
    }
  }
}

/** 本地更新列表里的某一部电影（新增 / 编辑 / 删除后调用，不用重新拉全量） */
export function patchFilmsStore(updater: (list: Film[]) => Film[]) {
  filmsStore.list = updater(filmsStore.list);
  filmsStore.updatedAt = Date.now();

  return filmsStore.list;
}

/** 滑鼠移到海報上（或手指按下）時預取詳情，點擊時就已經有資料 */
export async function prefetchDetail(filmId: string) {
  if (detailCache.has(filmId)) return;
  if (detailInflight.has(filmId)) return;

  const task = (async () => {
    const token = await getAccessToken();

    const response = await fetch(
      `/api/films/${encodeURIComponent(filmId)}/detail`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        cache: "no-store",
      }
    );

    if (!response.ok) {
      throw new Error(`prefetch ${filmId} failed: ${response.status}`);
    }

    const payload = (await response.json()) as DetailPayload;

    detailCache.set(filmId, payload);

    return payload;
  })();

  detailInflight.set(filmId, task);

  try {
    await task;
  } catch {
    // 預取失敗不影響正常流程
  } finally {
    if (detailInflight.get(filmId) === task) {
      detailInflight.delete(filmId);
    }
  }
}

/** 修改 / 删除电影后，让详情缓存失效 */
export function invalidateDetail(filmId: string) {
  detailCache.delete(String(filmId));
}

/** 退出时清空所有与账号相关的缓存 */
export function clearAllCaches() {
  filmsStore.list = [];
  filmsStore.updatedAt = 0;
  filmsStore.request = null;
  detailCache.clear();
  detailInflight.clear();
}
