
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getMember } from "@/lib/auth";

type Context = {
  params: Promise<{ id: string }>;
};

// 一次返回：電影資料 + 添加者昵称 + 全部成員評分 + 平均分
export async function GET(req: NextRequest, context: Context) {
  try {
    const { id } = await context.params;
    const admin = supabaseAdmin();

    const [member, filmRes, ratingsRes] = await Promise.all([
      getMember(req),
      admin.from("films").select("*").eq("id", id).maybeSingle(),
      admin
        .from("ratings")
        .select("*")
        .eq("film_id", id)
        .order("updated_at", { ascending: false }),
    ]);

    if (!member) {
      return NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      );
    }

    if (filmRes.error) throw filmRes.error;

    if (!filmRes.data) {
      return NextResponse.json(
        { error: "找不到这部电影。" },
        { status: 404 }
      );
    }

    if (ratingsRes.error) throw ratingsRes.error;

    const film = filmRes.data;
    const ratings = ratingsRes.data || [];

    // 查询电影添加者和所有评分成员的昵称
    const userIds = [
      ...new Set([
        ...ratings.map((item) => item.user_id),
        ...(film.added_by ? [film.added_by] : []),
      ]),
    ];

    let nicknames = new Map<string, string>();

    if (userIds.length > 0) {
      const { data, error } = await admin
        .from("members")
        .select("user_id, nickname")
        .in("user_id", userIds);

      if (error) throw error;

      nicknames = new Map(
        (data || []).map((m) => [
          m.user_id as string,
          m.nickname as string,
        ])
      );
    }

    // 为电影资料添加添加者昵称
    const filmWithNickname = {
      ...film,
      added_by_nickname: film.added_by
        ? nicknames.get(film.added_by) || "未知成员"
        : "未知成员",
    };

    // 为每条评分添加成员昵称
    const result = ratings.map((item) => ({
      ...item,
      nickname: nicknames.get(item.user_id) || "未知成员",
      is_mine: item.user_id === member.user_id,
    }));

    const average = result.length
      ? result.reduce((sum, item) => sum + Number(item.score), 0) /
        result.length
      : null;

    return NextResponse.json({
      film: filmWithNickname,
      ratings: result,
      average: average === null ? null : Number(average.toFixed(1)),
      count: result.length,
    });
  } catch (error) {
    console.error("Get film detail error:", error);

    return NextResponse.json(
      { error: "获取电影详情失败。" },
      { status: 500 }
    );
  }
}