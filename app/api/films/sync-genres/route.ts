
import { NextRequest, NextResponse } from "next/server";
//import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getMember } from "@/lib/auth";

async function currentMember(req: NextRequest) {
  return getMember(req);
}

// 仅管理员和 Owner 可以同步
export async function POST(req: NextRequest) {
  const member = await currentMember(req);

  if (!member) {
    return NextResponse.json(
      { error: "请先进入俱乐部。" },
      { status: 401 }
    );
  }

  if (member.role !== "admin" && member.role !== "owner") {
    return NextResponse.json(
      { error: "只有管理员可以执行分类同步。" },
      { status: 403 }
    );
  }

  const token = process.env.TMDB_READ_ACCESS_TOKEN;

  if (!token) {
    return NextResponse.json(
      { error: "TMDB Token 未配置。" },
      { status: 500 }
    );
  }

  try {
    // 只获取尚未录入分类、且有 TMDB ID 的电影
    const { data: films, error } = await supabaseAdmin()
      .from("films")
      .select("id, title, tmdb_id, genres")
      .not("tmdb_id", "is", null)
      .order("created_at", { ascending: true });

    if (error) throw error;

    const pending = films || [];

    let updated = 0;
    let skipped = 0;
    const failed: { title: string; reason: string }[] = [];

    for (const film of pending) {
      try {
        // 同时获取 TMDB 英文和中文电影资料
const [englishResponse, chineseResponse] = await Promise.all([
  fetch(
    `https://api.themoviedb.org/3/movie/${film.tmdb_id}?language=en-US`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        accept: "application/json",
      },
      cache: "no-store",
    }
  ),
  fetch(
    `https://api.themoviedb.org/3/movie/${film.tmdb_id}?language=zh-CN`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        accept: "application/json",
      },
      cache: "no-store",
    }
  ),
]);

if (!englishResponse.ok || !chineseResponse.ok) {
  failed.push({
    title: film.title,
    reason: `TMDB 返回状态：英文 ${englishResponse.status}，中文 ${chineseResponse.status}`,
  });
  continue;
}

const [englishMovie, chineseMovie] = await Promise.all([
  englishResponse.json(),
  chineseResponse.json(),
]);

// 建立中文分类 ID 对照表
const chineseGenreMap = new Map(
  (chineseMovie.genres || []).map(
    (genre: { id: number; name: string }) => [
      genre.id,
      genre.name,
    ]
  )
);

// 按照分类 ID 合并英文和中文名称
const genres = (englishMovie.genres || []).map(
  (genre: { id: number; name: string }) => ({
    id: genre.id,
    name: genre.name,
    name_zh: chineseGenreMap.get(genre.id) || genre.name,
  })
);

        if (genres.length === 0) {
          skipped++;
          continue;
        }

        const { error: updateError } = await supabaseAdmin()
          .from("films")
          .update({ genres })
          .eq("id", film.id);

        if (updateError) throw updateError;

        updated++;

        // 稍微降低请求频率
        await new Promise((resolve) => setTimeout(resolve, 250));
      } catch (error) {
        failed.push({
          title: film.title,
          reason:
            error instanceof Error
              ? error.message
              : "未知错误",
        });
      }
    }

    return NextResponse.json({
      success: true,
      total: pending.length,
      updated,
      skipped,
      failed,
    });
  } catch (error) {
    console.error("Genre sync error:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "分类同步失败。",
      },
      { status: 500 }
    );
  }
}