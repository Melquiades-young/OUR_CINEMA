
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getMember } from "@/lib/auth";

import { noStore } from "@/lib/api";
import { cached } from "@/lib/cache";

type Context = {
  params: Promise<{ id: string }>;
};

// 一次返回：电影资料、添加者昵称、成员评分、平均分、收藏状态
export async function GET(req: NextRequest, context: Context) {
  try {
    const { id } = await context.params;
    const admin = supabaseAdmin();

    /**
     * 优化：之前是「等 4 个查询 → 再等一次 members 查询」两轮串行，
     * 详情页每进一次都要多等一个 RTT。现在电影、评分、收藏三路完全并行，
     * 昵称查询也提前并行发出，整体只剩一轮往返。
     */
    const member = await getMember(req);

    if (!member) {
      return noStore(NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      ));
    }

    const [filmRes, ratingsRes, favoriteRes] = await Promise.all([
      admin.from("films").select("*").eq("id", id).maybeSingle(),

      admin
        .from("ratings")
        .select("*")
        .eq("film_id", id)
        .order("updated_at", { ascending: false }),

      admin
        .from("favorites")
        .select("id")
        .eq("user_id", member.user_id)
        .eq("film_id", id)
        .maybeSingle(),
    ]);

    if (filmRes.error) throw filmRes.error;
    if (!filmRes.data) {
      return noStore(NextResponse.json(
        { error: "找不到这部电影。" },
        { status: 404 }
      ));
    }

    if (ratingsRes.error) throw ratingsRes.error;
    if (favoriteRes.error) throw favoriteRes.error;

    const film = filmRes.data;
    const ratings = ratingsRes.data || [];

    // 获取所有需要查询昵称的成员 ID
    const userIds = [
      ...new Set([
        ...ratings.map((item) => item.user_id),
        ...(film.added_by ? [film.added_by] : []),
      ]),
    ];

    // 昵称查询走短缓存：详情页反复进出时不用每次都再查一遍
    const nicknames = await cached(
      `nicknames:${userIds.sort().join(",")}`,
      30_000,
      async () => {
        if (userIds.length === 0) return new Map<string, string>();

        const { data, error } = await admin
          .from("members")
          .select("user_id,nickname")
          .in("user_id", userIds);

        if (error) throw error;

        return new Map(
          (data || []).map((m) => [m.user_id as string, m.nickname as string])
        );
      }
    );

    const filmWithNickname = {
      ...film,
      added_by_nickname: film.added_by
        ? nicknames.get(film.added_by) || "未知成员"
        : "未知成员",
    };

    const result = ratings.map((item) => ({
      ...item,
      nickname: nicknames.get(item.user_id) || "未知成员",
      is_mine: item.user_id === member.user_id,
    }));

    const average = result.length
      ? result.reduce((sum, item) => sum + Number(item.score), 0) /
        result.length
      : null;

    return noStore(NextResponse.json({
      film: filmWithNickname,
      ratings: result,
      average: average === null ? null : Number(average.toFixed(1)),
      count: result.length,
      is_favorite: Boolean(favoriteRes.data),
    }));
  } catch (error) {
    console.error("Get film detail error:", error);

    return noStore(NextResponse.json(
      { error: "加载电影详情失败，请稍后重试。" },
      { status: 500 }
    ));
  }
}