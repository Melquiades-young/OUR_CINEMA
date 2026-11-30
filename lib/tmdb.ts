import { NextRequest } from "next/server";
import { cached } from "@/lib/cache";
import { json } from "@/lib/api";

/**
 * TMDB 搜索的统一实现。
 *
 * 用统一实现的原因：之前 `app/api/tmdb/search/route.ts` 里只认
 * `process.env.TMDB_READ_ACCESS_TOKEN`，一旦部署环境里缺失或改名，
 * 搜索接口就返回 500，而前端把错误静默吞掉（catch 里 setTmdbResults([])），
 * 表现就是「输入片名完全没反应」。
 *
 * 这里做了三件事：
 * 1. 兼容 TMDB_READ_ACCESS_TOKEN / TMDB_API_TOKEN 等多组环境变量名；
 * 2. 同时支持 v4 Read Access Token（Bearer）和 v3 api_key；
 * 3. 加了 5 分钟缓存与错误可观测性（前端能拿到具体原因）。
 */

export type TmdbSearchResult = {
  id: number;
  title: string;
  original_title: string;
  release_date: string;
  overview: string;
  poster_path: string | null;
  vote_average?: number;
};

type TmdbAuth = { token: string; mode: "bearer" } | { key: string; mode: "key" };

/** TMDB API 根地址（可覆盖，便于自测 / 代理） */
function tmdbBase() {
  return (
    process.env.TMDB_API_BASE_URL || "https://api.themoviedb.org"
  ).replace(/\/$/, "");
}

function resolveAuth(): TmdbAuth | null {
  const bearer =
    process.env.TMDB_READ_ACCESS_TOKEN ||
    process.env.TMDB_API_READ_ACCESS_TOKEN ||
    process.env.TMDB_ACCESS_TOKEN ||
    process.env.TMDB_BEARER_TOKEN;

  if (bearer) {
    return { token: bearer.trim(), mode: "bearer" };
  }

  const key =
    process.env.TMDB_API_KEY ||
    process.env.NEXT_PUBLIC_TMDB_API_KEY ||
    process.env.TMDB_KEY;

  if (key) {
    return { key: key.trim(), mode: "key" };
  }

  return null;
}

export async function handleTmdbSearch(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("query")?.trim();

  if (!query) {
    return json({ results: [] });
  }

  const auth = resolveAuth();

  if (!auth) {
    console.error(
      "[TMDB SEARCH] 缺少 TMDB 凭证，请配置 TMDB_READ_ACCESS_TOKEN（v4 Bearer Token）或 TMDB_API_KEY（v3 API Key）。"
    );

    return json(
      {
        results: [],
        error:
          "TMDB API Token is not configured.（缺少 TMDB_READ_ACCESS_TOKEN 环境变量）",
      },
      { status: 500 }
    );
  }

  const key = `tmdb:search:${query.toLowerCase()}`;

  try {
    const payload = await cached<TmdbSearchResult[]>(
      key,
      5 * 60_000,
      async () => {
        const url = new URL(`${tmdbBase()}/3/search/movie`);

        url.searchParams.set("query", query);
        url.searchParams.set("language", "zh-CN");
        url.searchParams.set("include_adult", "false");
        url.searchParams.set("page", "1");

        if (auth.mode === "key") {
          url.searchParams.set("api_key", auth.key);
        }

        const response = await fetch(url, {
          headers:
            auth.mode === "bearer"
              ? {
                  Authorization: `Bearer ${auth.token}`,
                  accept: "application/json",
                }
              : { accept: "application/json" },
          // TMDB 结果变化很慢，用 Next 的 data cache 再兜一层
          next: { revalidate: 300 },
        });

        if (!response.ok) {
          const text = await response.text();

          console.error("[TMDB SEARCH] upstream error:", response.status, text);

          throw new Error(
            `TMDB 返回 ${response.status}，请检查 Token 是否有效。`
          );
        }

        const data = (await response.json()) as {
          results?: Record<string, unknown>[];
        };

        return (data.results ?? []).slice(0, 10).map((movie) => ({
          id: Number(movie.id),
          title: String(movie.title ?? ""),
          original_title: String(movie.original_title ?? ""),
          release_date: String(movie.release_date ?? ""),
          overview: String(movie.overview ?? ""),
          poster_path: (movie.poster_path as string | null) ?? null,
          vote_average:
            typeof movie.vote_average === "number"
              ? movie.vote_average
              : undefined,
        }));
      }
    );

    return json({ results: payload });
  } catch (error) {
    console.error("[TMDB SEARCH] error:", error);

    return json(
      {
        results: [],
        error:
          error instanceof Error
            ? error.message
            : "Unable to connect to TMDB.",
      },
      { status: 502 }
    );
  }
}

type TmdbMovieDetail = Record<string, unknown> & {
  genres?: { id: number; name: string }[];
  credits?: { crew?: { job?: string; name?: string }[] };
  production_countries?: { name?: string }[];
  runtime?: number;
};

export async function handleTmdbMovie(id: string) {
  const auth = resolveAuth();

  if (!auth) {
    return json(
      { error: "TMDB API Token is not configured." },
      { status: 500 }
    );
  }

  try {
    const payload = await cached<Record<string, unknown>>(
      `tmdb:movie:${id}`,
      30 * 60_000,
      async () => {
        const url = new URL(`${tmdbBase()}/3/movie/${id}`);

        url.searchParams.set("language", "zh-CN");
        url.searchParams.set("append_to_response", "credits");

        if (auth.mode === "key") {
          url.searchParams.set("api_key", auth.key);
        }

        const response = await fetch(url, {
          headers:
            auth.mode === "bearer"
              ? {
                  Authorization: `Bearer ${auth.token}`,
                  accept: "application/json",
                }
              : { accept: "application/json" },
          next: { revalidate: 1800 },
        });

        if (!response.ok) {
          const text = await response.text();

          console.error("[TMDB MOVIE] upstream error:", response.status, text);

          throw new Error(`TMDB 返回 ${response.status}。`);
        }

        const movie = (await response.json()) as TmdbMovieDetail;

        const director =
          movie.credits?.crew?.find((person) => person.job === "Director")
            ?.name ?? null;

        return {
          id: movie.id,
          title: movie.title,
          original_title: movie.original_title,
          year: movie.release_date
            ? Number(String(movie.release_date).slice(0, 4)) || null
            : null,
          poster_path: movie.poster_path ?? null,
          overview: movie.overview ?? null,
          runtime: movie.runtime ?? null,
          director,
          country: movie.production_countries?.[0]?.name ?? null,
          genres: (movie.genres ?? []).map((genre) => ({
            id: genre.id,
            name: genre.name,
            name_zh: genre.name,
          })),
        };
      }
    );

    return json({ movie: payload });
  } catch (error) {
    console.error("[TMDB MOVIE] error:", error);

    return json(
      { error: error instanceof Error ? error.message : "获取电影详情失败。" },
      { status: 502 }
    );
  }
}
