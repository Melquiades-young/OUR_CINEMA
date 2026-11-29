
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getMember } from "@/lib/auth";

type Context = {
  params: Promise<{ id: string }>;
};

// 一次返回：电影资料、添加者昵称、成员评分、平均分、收藏状态
export async function GET(req: NextRequest, context: Context) {
  try {
    const { id } = await context.params;
    const admin = supabaseAdmin();

    // 成员身份验证
    const memberPromise = getMember(req);

    // 等待成员身份验证完成后，立即查询收藏状态
    // 这样收藏查询可以和电影、评分查询并行执行
    const favoritePromise = memberPromise.then((member) => {
      if (!member) return null;

      return admin
        .from("favorites")
        .select("id")
        .eq("user_id", member.user_id)
        .eq("film_id", id)
        .maybeSingle();
    });

    // 并行获取成员、电影、评分和收藏状态
    const [member, filmRes, ratingsRes, favoriteRes] =
      await Promise.all([
        memberPromise,

        admin
          .from("films")
          .select("*")
          .eq("id", id)
          .maybeSingle(),

        admin
          .from("ratings")
          .select("*")
          .eq("film_id", id)
          .order("updated_at", { ascending: false }),

        favoritePromise,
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
    if (favoriteRes?.error) throw favoriteRes.error;

    const film = filmRes.data;
    const ratings = ratingsRes.data || [];

    // 获取所有需要查询昵称的成员 ID
    const userIds = [
      ...new Set([
        ...ratings.map((item) => item.user_id),
        ...(film.added_by ? [film.added_by] : []),
      ]),
    ];

    // 查询成员昵称
    let nicknames = new Map<string, string>();

    if (userIds.length > 0) {
      const { data, error } = await admin
        .from("members")
        .select("user_id,nickname")
        .in("user_id", userIds);

      if (error) throw error;

      nicknames = new Map(
        (data || []).map((m) => [
          m.user_id as string,
          m.nickname as string,
        ])
      );
    }

    // 添加电影添加者昵称
    const filmWithNickname = {
      ...film,
      added_by_nickname: film.added_by
        ? nicknames.get(film.added_by) || "未知成员"
        : "未知成员",
    };

    // 添加评分者昵称和是否为当前成员自己的评分
    const result = ratings.map((item) => ({
      ...item,
      nickname: nicknames.get(item.user_id) || "未知成员",
      is_mine: item.user_id === member.user_id,
    }));

    // 计算平均分
    const average = result.length
      ? result.reduce(
          (sum, item) => sum + Number(item.score),
          0
        ) / result.length
      : null;

    return NextResponse.json({
      film: filmWithNickname,
      ratings: result,
      average:
        average === null ? null : Number(average.toFixed(1)),
      count: result.length,

      // 新增：当前成员是否收藏了这部电影
      is_favorite: Boolean(favoriteRes?.data),
    });
  } catch (error) {
    console.error("Get film detail error:", error);

    return NextResponse.json(
      { error: "加载电影详情失败，请稍后重试。" },
      { status: 500 }
    );
  }
}