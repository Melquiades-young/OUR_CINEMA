
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase-admin";

async function getMember(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  const token = authHeader?.replace("Bearer ", "");

  if (!token) return null;

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );

  const { data: authData, error: authError } =
    await supabase.auth.getUser(token);

  if (authError || !authData.user) return null;

  const { data: member, error } = await supabaseAdmin()
    .from("members")
    .select("user_id, nickname, role, active")
    .eq("user_id", authData.user.id)
    .single();

  if (error || !member || !member.active) return null;

  return member;
}

// GET: 查看某位成员的观影记录
export async function GET(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return NextResponse.json(
        { error: "未登录或成员身份无效" },
        { status: 401 }
      );
    }

    const targetUserId =
      req.nextUrl.searchParams.get("user_id") || member.user_id;

    const { data, error } = await supabaseAdmin()
      .from("watch_records")
      .select(`
        id,
        film_id,
        user_id,
        watched_at,
        is_group_screening,
        note,
        created_at,
        films (
          id,
          tmdb_id,
          title,
          original_title,
          year,
          poster_path,
          overview,
          director,
          country,
          runtime
        )
      `)
      .eq("user_id", targetUserId)
      .order("watched_at", { ascending: false })
      .order("created_at", { ascending: false });

    if (error) throw error;

    const records = (data || []).map((item) => ({
      ...item,
      is_mine: item.user_id === member.user_id,
      can_manage:
        item.user_id === member.user_id ||
        member.role === "admin" ||
        member.role === "owner",
    }));

    return NextResponse.json({ records });
  } catch (error) {
    console.error("GET watch records error:", error);
    return NextResponse.json(
      { error: "获取观影记录失败" },
      { status: 500 }
    );
  }
}

// POST: 手动添加观影记录
export async function POST(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return NextResponse.json(
        { error: "未登录或成员身份无效" },
        { status: 401 }
      );
    }

    const {
      film_id,
      watched_at,
      is_group_screening,
      note,
    } = await req.json();

    if (!film_id || typeof film_id !== "string") {
      return NextResponse.json(
        { error: "请选择一部电影" },
        { status: 400 }
      );
    }

    const watchedDate =
      watched_at || new Date().toISOString().slice(0, 10);

    if (
      typeof watchedDate !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(watchedDate) ||
      Number.isNaN(Date.parse(`${watchedDate}T00:00:00Z`)) ||
      new Date(`${watchedDate}T00:00:00Z`)
        .toISOString()
        .slice(0, 10) !== watchedDate
    ) {
      return NextResponse.json(
        { error: "观影日期格式不正确" },
        { status: 400 }
      );
    }

    if (
      is_group_screening !== undefined &&
      typeof is_group_screening !== "boolean"
    ) {
      return NextResponse.json(
        { error: "观影类型格式不正确" },
        { status: 400 }
      );
    }

    if (note !== undefined && note !== null && typeof note !== "string") {
      return NextResponse.json(
        { error: "备注格式不正确" },
        { status: 400 }
      );
    }

    const cleanNote = note?.trim() || null;

    if (cleanNote && cleanNote.length > 2000) {
      return NextResponse.json(
        { error: "备注不能超过 2000 个字符" },
        { status: 400 }
      );
    }

    const { data, error } = await supabaseAdmin()
      .from("watch_records")
      .insert({
        film_id,
        user_id: member.user_id,
        watched_at: watchedDate,
        is_group_screening: is_group_screening ?? false,
        note: cleanNote,
      })
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({
      ok: true,
      record: data,
    });
  } catch (error) {
    console.error("POST watch records error:", error);
    return NextResponse.json(
      { error: "添加观影记录失败，请检查电影是否存在" },
      { status: 500 }
    );
  }
}

// DELETE: 删除观影记录
export async function DELETE(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return NextResponse.json(
        { error: "未登录或成员身份无效" },
        { status: 401 }
      );
    }

    const { id } = await req.json();

    if (!id || typeof id !== "string") {
      return NextResponse.json(
        { error: "缺少观影记录 ID" },
        { status: 400 }
      );
    }

    const { data: record, error: findError } =
      await supabaseAdmin()
        .from("watch_records")
        .select("id, user_id")
        .eq("id", id)
        .single();

    if (findError || !record) {
      return NextResponse.json(
        { error: "观影记录不存在" },
        { status: 404 }
      );
    }

    const isAdmin =
      member.role === "admin" || member.role === "owner";

    if (record.user_id !== member.user_id && !isAdmin) {
      return NextResponse.json(
        { error: "你没有权限删除这条记录" },
        { status: 403 }
      );
    }

    const { error } = await supabaseAdmin()
      .from("watch_records")
      .delete()
      .eq("id", id);

    if (error) throw error;

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE watch records error:", error);
    return NextResponse.json(
      { error: "删除观影记录失败" },
      { status: 500 }
    );
  }
}
