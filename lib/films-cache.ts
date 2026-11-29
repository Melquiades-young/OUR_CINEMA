import type { Film } from "@/lib/types";
import { supabaseBrowser } from "@/lib/supabase-browser";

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

/** 列表页电影缓存，路由切换时保留 */
export const FILMS_CACHE_TTL_MS = 30_000;

export const filmsStore: {
  list: Film[];
  updatedAt: number;
} = {
  list: [],
  updatedAt: 0,
};

/** 詳情頁快取：filmId -> 完整詳情 */
export const detailCache = new Map<string, DetailPayload>();

const inflight = new Set<string>();

/** 滑鼠移到海報上（或手指按下）時預取詳情，點擊時就已經有資料 */
export async function prefetchDetail(filmId: string) {
  if (detailCache.has(filmId) || inflight.has(filmId)) return;

  inflight.add(filmId);

  try {
    const { data } = await supabaseBrowser().auth.getSession();
    const token = data.session?.access_token;

    if (!token) return;

    const r = await fetch(`/api/films/${encodeURIComponent(filmId)}/detail`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (r.ok) {
      detailCache.set(filmId, (await r.json()) as DetailPayload);
    }
  } catch {
    // 預取失敗不影響正常流程
  } finally {
    inflight.delete(filmId);
  }
}