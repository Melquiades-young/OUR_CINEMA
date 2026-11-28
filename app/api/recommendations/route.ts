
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

// GET: 查看推荐列表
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
      .from("recommendations")
      .select(`
        id,
        user_id,
        film_id,
        reason,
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
      .order("created_at", { ascending: false });

    if (error) throw error;

    const recommendations = (data || []).map((item) => ({
      ...item,
      is_mine: item.user_id === member.user_id,
      can_manage:
        item.user_id === member.user_id ||
        member.role === "admin" ||
        member.role === "owner",
    }));

    return NextResponse.json({ recommendations });
  } catch (error) {
    console.error("GET recommendations error:", error);
    return NextResponse.json(
      { error: "获取推荐列表失败" },
      { status: 500 }
    );
  }
}

// POST: 添加或更新自己的推荐
export async function POST(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return NextResponse.json(
        { error: "未登录或成员身份无效" },
        { status: 401 }
      );
    }

    const { film_id, reason } = await req.json();

    if (!film_id || typeof film_id !== "string") {
      return NextResponse.json(
        { error: "请选择一部电影" },
        { status: 400 }
      );
    }

    if (
      reason !== undefined &&
      reason !== null &&
      typeof reason !== "string"
    ) {
      return NextResponse.json(
        { error: "推荐理由格式不正确" },
        { status: 400 }
      );
    }

    const cleanReason = reason?.trim() || null;

    if (cleanReason && cleanReason.length > 2000) {
      return NextResponse.json(
        { error: "推荐理由不能超过 2000 个字符" },
        { status: 400 }
      );
    }

    const { data, error } = await supabaseAdmin()
      .from("recommendations")
      .upsert(
        {
          user_id: member.user_id,
          film_id,
          reason: cleanReason,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,film_id" }
      )
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({
      ok: true,
      recommendation: data,
    });
  } catch (error) {
    console.error("POST recommendations error:", error);
    return NextResponse.json(
      { error: "添加推荐失败，请检查电影是否存在" },
      { status: 500 }
    );
  }
}

// DELETE: 删除自己的推荐，管理员可以管理全部推荐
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
        { error: "缺少推荐记录 ID" },
        { status: 400 }
      );
    }

    const { data: recommendation, error: findError } =
      await supabaseAdmin()
        .from("recommendations")
        .select("id, user_id")
        .eq("id", id)
        .single();

    if (findError || !recommendation) {
      return NextResponse.json(
        { error: "推荐记录不存在" },
        { status: 404 }
      );
    }

    const isAdmin =
      member.role === "admin" || member.role === "owner";

    if (
      recommendation.user_id !== member.user_id &&
      !isAdmin
    ) {
      return NextResponse.json(
        { error: "你没有权限删除这条推荐" },
        { status: 403 }
      );
    }

    const { error } = await supabaseAdmin()
      .from("recommendations")
      .delete()
      .eq("id", id);

    if (error) throw error;

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE recommendations error:", error);
    return NextResponse.json(
      { error: "删除推荐失败" },
      { status: 500 }
    );
  }
}
