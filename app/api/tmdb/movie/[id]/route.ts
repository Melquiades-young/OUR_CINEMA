
import { NextRequest, NextResponse } from "next/server";

type Context = {
  params: Promise<{ id: string }>;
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
    });
  } catch (error) {
    console.error("TMDB movie detail error:", error);

    return NextResponse.json(
      { error: "连接 TMDB 失败。" },
      { status: 500 }
    );
  }
}
