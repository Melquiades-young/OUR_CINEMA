
import { NextRequest, NextResponse } from "next/server";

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

export async function GET(
  _request: NextRequest,
  context: Context
) {
  const { id } = await context.params;
  const token = process.env.TMDB_READ_ACCESS_TOKEN;

  if (!/^\d+$/.test(id)) {
    return NextResponse.json(
      { error: "无效的 TMDB 电影 ID。" },
      { status: 400 }
    );
  }

  if (!token) {
    return NextResponse.json(
      { error: "TMDB Token 未配置。" },
      { status: 500 }
    );
  }

  try {
    const url = new URL(
      `https://api.themoviedb.org/3/movie/${id}`
    );

    url.searchParams.set("language", "zh-CN");
    url.searchParams.set("append_to_response", "credits");

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        accept: "application/json",
      },
      cache: "no-store",
    });

    if (!response.ok) {
      return NextResponse.json(
        { error: "无法获取电影详情。" },
        { status: response.status }
      );
    }

    const movie = await response.json();

    const director =
      movie.credits?.crew?.find(
        (person: { job: string }) => person.job === "Director"
      )?.name || "";

    const genres = (movie.genres || []).map(
      (genre: { id: number; name: string }) => {
        const translated = genreMap[genre.id];

        return {
          id: genre.id,
          name: translated?.name || genre.name,
          name_zh: translated?.name_zh || genre.name,
        };
      }
    );

    return NextResponse.json({
      id: movie.id,
      title: movie.title || "",
      original_title: movie.original_title || "",
      year: movie.release_date
        ? Number(movie.release_date.slice(0, 4))
        : null,
      poster_path: movie.poster_path || null,
      overview: movie.overview || "",
      director,
      country:
        movie.production_countries?.[0]?.name || "",
      runtime: movie.runtime || null,
      genres,
    });
  } catch (error) {
    console.error("TMDB movie detail error:", error);

    return NextResponse.json(
      { error: "连接 TMDB 失败。" },
      { status: 500 }
    );
  }
}