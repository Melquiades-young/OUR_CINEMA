import { NextRequest } from "next/server";
import { handleTmdbSearch } from "@/lib/tmdb";

// TMDB 片名搜索
export async function GET(request: NextRequest) {
  return handleTmdbSearch(request);
}
