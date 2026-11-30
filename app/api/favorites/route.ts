
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getMember } from "@/lib/auth";

import { noStore } from "@/lib/api";

export async function GET(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return noStore(NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      ));
    }

    const admin = supabaseAdmin();
    const filmId = new URL(req.url).searchParams.get("film_id");

    // 查询某一部电影是否已收藏
    if (filmId) {
      const { data, error } = await admin
        .from("favorites")
        .select("id, film_id, created_at")
        .eq("user_id", member.user_id)
        .eq("film_id", filmId)
        .maybeSingle();

      if (error) throw error;

      return noStore(NextResponse.json({
        is_favorite: !!data,
        favorite: data,
      }));
    }

    // 查询当前成员的全部收藏
    const { data, error } = await admin
      .from("favorites")
      .select("id, film_id, created_at")
      .eq("user_id", member.user_id)
      .order("created_at", { ascending: false });

    if (error) throw error;

    return noStore(NextResponse.json({
      favorites: data || [],
    }));
  } catch (error) {
    console.error("Favorites GET error:", error);

    return noStore(NextResponse.json(
      { error: "获取收藏失败。" },
      { status: 500 }
    ));
  }
}

export async function POST(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return noStore(NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      ));
    }

    const { film_id } = await req.json();

    if (!film_id) {
      return noStore(NextResponse.json(
        { error: "缺少电影 ID。" },
        { status: 400 }
      ));
    }

    const admin = supabaseAdmin();

    const { data, error } = await admin
      .from("favorites")
      .insert({
        user_id: member.user_id,
        film_id,
      })
      .select("id, film_id, created_at")
      .single();

    if (error) {
      // 已经收藏过，不重复创建
      if (error.code === "23505") {
        return noStore(NextResponse.json({
          success: true,
          already_favorited: true,
        }));
      }

      throw error;
    }

    return noStore(NextResponse.json({
      success: true,
      favorite: data,
    }));
  } catch (error) {
    console.error("Favorites POST error:", error);

    return noStore(NextResponse.json(
      { error: "添加收藏失败。" },
      { status: 500 }
    ));
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return noStore(NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      ));
    }

    const { film_id } = await req.json();

    if (!film_id) {
      return noStore(NextResponse.json(
        { error: "缺少电影 ID。" },
        { status: 400 }
      ));
    }

    const admin = supabaseAdmin();

    const { error } = await admin
      .from("favorites")
      .delete()
      .eq("user_id", member.user_id)
      .eq("film_id", film_id);

    if (error) throw error;

    return noStore(NextResponse.json({
      success: true,
    }));
  } catch (error) {
    console.error("Favorites DELETE error:", error);

    return noStore(NextResponse.json(
      { error: "取消收藏失败。" },
      { status: 500 }
    ));
  }
}