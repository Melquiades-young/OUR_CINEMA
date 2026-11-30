import { NextRequest } from "next/server";
import { handleTmdbMovie } from "@/lib/tmdb";
import { json } from "@/lib/api";

type Context = {
  params: Promise<{ id: string }>;
};

// TMDB Movie Genre ID → 英文名称 + 中文名称
const genreMap: Record<number, { name: string; name_zh: string }> = {
  28: { name: "Action", name_zh: "动作" },
  12: { name: "Adventure", name_zh: "冒险" },
  16: { name: "Animation", name_zh: "动画" },
  35: { name: "Comedy", name_zh: "喜剧" },
  80: { name: "Crime", name_zh: "犯罪" },
  99: { name: "Documentary", name_zh: "纪录片" },
  18: { name: "Drama", name_zh: "剧情" },
  10751: { name: "Family", name_zh: "家庭" },
  14: { name: "Fantasy", name_zh: "奇幻" },
  36: { name: "History", name_zh: "历史" },
  27: { name: "Horror", name_zh: "恐怖" },
  10402: { name: "Music", name_zh: "音乐" },
  9648: { name: "Mystery", name_zh: "悬疑" },
  10749: { name: "Romance", name_zh: "爱情" },
  878: { name: "Science Fiction", name_zh: "科幻" },
  10770: { name: "TV Movie", name_zh: "电视电影" },
  53: { name: "Thriller", name_zh: "惊悚" },
  10752: { name: "War", name_zh: "战争" },
  37: { name: "Western", name_zh: "西部" },
};

export async function GET(_request: NextRequest, context: Context) {
  const { id } = await context.params;

  if (!/^\d+$/.test(id)) {
    return json({ error: "无效的 TMDB 电影 ID。" }, { status: 400 });
  }

  const response = await handleTmdbMovie(id);

  if (!response.ok) {
    return response;
  }

  // 把 TMDB 的英文类型名翻译成中英对照
  const payload = (await response.json()) as {
    movie: {
      genres?: { id: number; name: string; name_zh: string }[];
      [key: string]: unknown;
    };
  };

  const movie = payload.movie;

  if (Array.isArray(movie.genres)) {
    movie.genres = movie.genres.map((genre) => {
      const translated = genreMap[genre.id];

      return {
        id: genre.id,
        name: translated?.name || genre.name,
        name_zh: translated?.name_zh || genre.name_zh || genre.name,
      };
    });
  }

  return json(movie);
}
