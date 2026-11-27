
import { NextRequest, NextResponse } from "next/server";

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("query")?.trim();

  if (!query) {
    return NextResponse.json({ results: [] });
  }

  const token = process.env.TMDB_READ_ACCESS_TOKEN;

  if (!token) {
    return NextResponse.json(
      { error: "TMDB API Token is not configured." },
      { status: 500 }
    );
  }

  try {
    const url = new URL("https://api.themoviedb.org/3/search/movie");
    url.searchParams.set("query", query);
    url.searchParams.set("language", "zh-CN");
    url.searchParams.set("include_adult", "false");
    url.searchParams.set("page", "1");

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        accept: "application/json",
      },
      next: { revalidate: 0 },
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("TMDB API error:", response.status, errorText);

      return NextResponse.json(
        { error: "TMDB search failed." },
        { status: response.status }
      );
    }

    const data = await response.json();

    const results = (data.results ?? []).slice(0, 10).map((movie: any) => ({
      id: movie.id,
      title: movie.title,
      original_title: movie.original_title,
      release_date: movie.release_date,
      overview: movie.overview,
      poster_path: movie.poster_path,
      vote_average: movie.vote_average,
    }));

    return NextResponse.json({ results });
  } catch (error) {
    console.error("TMDB search error:", error);

    return NextResponse.json(
      { error: "Unable to connect to TMDB." },
      { status: 500 }
    );
  }
}
