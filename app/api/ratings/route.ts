
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase-admin";

async function getMember(req: NextRequest) {
  const auth = req.headers.get("authorization");
  const token = auth?.replace(/^Bearer\s+/i, "");

  if (!token) return null;

  const verifier = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false } }
  );

  const { data, error } = await verifier.auth.getUser(token);

  if (error || !data.user) return null;

  const admin = supabaseAdmin();

  const { data: member, error: memberError } = await admin
    .from("members")
    .select("user_id, nickname, role, active")
    .eq("user_id", data.user.id)
    .maybeSingle();

  if (memberError || !member?.active) return null;

  return member;
}

// 获取某部电影的所有成员评分
export async function GET(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      );
    }

    const filmId = req.nextUrl.searchParams.get("film_id");

    if (!filmId) {
      return NextResponse.json(
        { error: "缺少电影 ID。" },
        { status: 400 }
      );
    }

    const admin = supabaseAdmin();

    const { data: ratings, error } = await admin
      .from("ratings")
      .select("*")
      .eq("film_id", filmId)
      .order("updated_at", { ascending: false });

    if (error) throw error;

    const userIds = [...new Set(
      (ratings || []).map((item) => item.user_id)
    )];

    let members: { user_id: string; nickname: string }[] = [];

    if (userIds.length > 0) {
      const { data, error: membersError } = await admin
        .from("members")
        .select("user_id, nickname")
        .in("user_id", userIds);

      if (membersError) throw membersError;
      members = data || [];
    }

    const memberMap = new Map(
      members.map((item) => [item.user_id, item.nickname])
    );

    const result = (ratings || []).map((item) => ({
      ...item,
      nickname: memberMap.get(item.user_id) || "Unknown",
      is_mine: item.user_id === member.user_id
    }));

    const average = result.length
      ? result.reduce((sum, item) => sum + Number(item.score), 0)
        / result.length
      : null;

    return NextResponse.json({
      ratings: result,
      average: average === null ? null : Number(average.toFixed(1)),
      count: result.length
    });

  } catch (error) {
    console.error("Get ratings error:", error);

    return NextResponse.json(
      { error: "获取评分失败。" },
      { status: 500 }
    );
  }
}

// 添加或修改自己的评分和个人短评
export async function POST(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      );
    }

    const { film_id, score, review } = await req.json();

    if (!film_id || score === undefined || score === null || score === "") {
      return NextResponse.json(
        { error: "请填写电影 ID 和评分。" },
        { status: 400 }
      );
    }

    const numericScore = Number(score);

    if (
      !Number.isFinite(numericScore) ||
      numericScore < 0 ||
      numericScore > 10 ||
      !Number.isInteger(numericScore * 10)
    ) {
      return NextResponse.json(
        { error: "评分必须在 0–10 之间，最多保留一位小数。" },
        { status: 400 }
      );
    }

    const cleanReview = typeof review === "string"
      ? review.trim()
      : "";

    if (cleanReview.length > 5000) {
      return NextResponse.json(
        { error: "个人短评不能超过 5000 个字符。" },
        { status: 400 }
      );
    }

    const admin = supabaseAdmin();

    const { data: film, error: filmError } = await admin
      .from("films")
      .select("id")
      .eq("id", film_id)
      .maybeSingle();

    if (filmError) throw filmError;

    if (!film) {
      return NextResponse.json(
        { error: "电影不存在。" },
        { status: 404 }
      );
    }

    const { data: rating, error } = await admin
      .from("ratings")
      .upsert(
        {
          film_id,
          user_id: member.user_id,
          score: numericScore,
          review: cleanReview,
          updated_at: new Date().toISOString()
        },
        { onConflict: "film_id,user_id" }
      )
      .select()
      .single();

    if (error) throw error;

    // 检查当前用户是否已有这部电影的观影记录
    const { data: existingRecord, error: watchCheckError } =
      await admin
        .from("watch_records")
        .select("id")
        .eq("film_id", film_id)
        .eq("user_id", member.user_id)
        .limit(1)
        .maybeSingle();

    if (watchCheckError) throw watchCheckError;

    let watchRecordCreated = false;

    // 如果没有观影记录，则自动创建一条
    if (!existingRecord) {
      const { error: watchInsertError } = await admin
        .from("watch_records")
        .insert({
          film_id,
          user_id: member.user_id
        });

      if (watchInsertError) throw watchInsertError;

      watchRecordCreated = true;
    }

    return NextResponse.json({
      ok: true,
      rating,
      watch_record_created: watchRecordCreated
    });


  } catch (error) {
    console.error("Save rating error:", error);

    return NextResponse.json(
      { error: "保存评分失败。" },
      { status: 500 }
    );
  }
}

// 删除自己的评分和个人短评
export async function DELETE(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      );
    }

    const { film_id } = await req.json();

    if (!film_id) {
      return NextResponse.json(
        { error: "缺少电影 ID。" },
        { status: 400 }
      );
    }

    const { error } = await supabaseAdmin()
      .from("ratings")
      .delete()
      .eq("film_id", film_id)
      .eq("user_id", member.user_id);

    if (error) throw error;

    return NextResponse.json({ ok: true });

  } catch (error) {
    console.error("Delete rating error:", error);

    return NextResponse.json(
      { error: "删除评分失败。" },
      { status: 500 }
    );
  }
}