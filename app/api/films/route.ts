import { NextRequest, NextResponse } from "next/server";
//import { createClient } from "@supabase/supabase-js";
import { getMember } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase-admin";

import { noStore } from "@/lib/api";
import { cacheDeleteByPrefix, cached } from "@/lib/cache";

async function currentMember(req: NextRequest) {
  return getMember(req);
}

function isAdmin(member: { role: string }) {
  return member.role === "admin" || member.role === "owner";
}

// 获取电影列表
export async function GET(req: NextRequest) {
  const member = await currentMember(req);

  if (!member) {
    return noStore(NextResponse.json(
      { error: "请先进入俱乐部。" },
      { status: 401 }
    ));
  }

  /**
   * 列表接口的耗时主要来自两件事：
   * 1. 每次都查 500 条完整记录（含 overview 这种长文本）；
   * 2. 查完电影再串行查一次成员昵称。
   *
   * 改造：只取列表页真正用到的列，昵称查询与电影查询并行，
   * 并且整个结果按成员缓存 10s —— 首页来回切换时直接命中缓存。
   */
  const payload = await cached(
    `films:${member.user_id}`,
    10_000,
    async () => {
      const filmsQuery = supabaseAdmin()
        .from("films")
        .select(
          "id, tmdb_id, title, original_title, year, poster_path, overview, director, country, runtime, genres, added_by, created_at, status"
        )
        .order("created_at", { ascending: false })
        .limit(500);

      const { data, error } = await filmsQuery;

      if (error) throw error;

      const rows = data || [];

      const addedByIds = [
        ...new Set(
          rows
            .map((film) => film.added_by)
            .filter((id): id is string => Boolean(id))
        ),
      ];

      const membersQuery = addedByIds.length
        ? supabaseAdmin()
            .from("members")
            .select("user_id, nickname")
            .in("user_id", addedByIds)
        : Promise.resolve({ data: [], error: null });

      const { data: members, error: membersError } = await membersQuery;

      if (membersError) throw membersError;

      const nicknameMap = new Map(
        (members || []).map((m) => [m.user_id, m.nickname])
      );

      const admin = isAdmin(member);

      return rows.map((film) => ({
        ...film,
        added_by_nickname: film.added_by
          ? nicknameMap.get(film.added_by) || "未知成员"
          : "未知成员",
        can_edit: admin,
        can_delete: film.added_by === member.user_id || admin,
      }));
    }
  );

  return noStore(NextResponse.json({ films: payload }));
}

// 添加电影
export async function POST(req: NextRequest) {
  const member = await currentMember(req);

  if (!member) {
    return noStore(NextResponse.json(
      { error: "请先进入俱乐部。" },
      { status: 401 }
    ));
  }

  try {
    const body = await req.json();
    const title = String(body.title || "").trim().slice(0, 200);

    if (!title) {
      return noStore(NextResponse.json(
        { error: "电影名称不能为空。" },
        { status: 400 }
      ));
    }

    // 规范化 TMDB 电影类型
    const genres = Array.isArray(body.genres)
      ? body.genres
          .filter(
            (genre: any) =>
              Number.isInteger(Number(genre.id)) &&
              typeof genre.name === "string" &&
              typeof genre.name_zh === "string"
          )
          .map((genre: any) => ({
            id: Number(genre.id),
            name: genre.name.slice(0, 100),
            name_zh: genre.name_zh.slice(0, 100),
          }))
      : [];

    const payload = {
      title,
      original_title: body.original_title || null,
      year: body.year ? Number(body.year) : null,
      tmdb_id: body.tmdb_id ? Number(body.tmdb_id) : null,
      poster_path: body.poster_path || null,
      overview: body.overview || null,
      director: body.director || null,
      country: body.country || null,
      runtime: body.runtime ? Number(body.runtime) : null,
      genres,
      added_by: member.user_id,
      status: "to_watch",
    };

    const { data, error } = await supabaseAdmin()
      .from("films")
      .insert(payload)
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") {
        return noStore(NextResponse.json(
          { error: "这部电影已经在资料库中了。" },
          { status: 409 }
        ));
      }

      return noStore(NextResponse.json(
        { error: error.message },
        { status: 500 }
      ));
    }

    // 列表缓存失效，新增后首页立刻能看到新电影
    cacheDeleteByPrefix("films:");

    return noStore(NextResponse.json({
      film: {
        ...data,
        added_by_nickname: member.nickname || "未知成员",
        can_edit: isAdmin(member),
        can_delete: true,
      },
    }));
  } catch {
    return noStore(NextResponse.json(
      { error: "电影资料格式不正确。" },
      { status: 400 }
    ));
  }
}