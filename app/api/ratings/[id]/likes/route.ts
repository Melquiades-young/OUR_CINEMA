
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { notifyLike } from "@/lib/notifications";
import { getMember } from "@/lib/auth";

import { noStore } from "@/lib/api";
import { cacheDeleteByPrefix } from "@/lib/cache";

type Context = {
  params: Promise<{ id: string }>;
};

// 获取影评点赞信息
export async function GET(req: NextRequest, context: Context) {
  try {
    const { id: ratingId } = await context.params;
    const member = await getMember(req);

    if (!member) {
      return noStore(NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      ));
    }

    const admin = supabaseAdmin();

    const { data: rating, error: ratingError } = await admin
      .from("ratings")
      .select("id")
      .eq("id", ratingId)
      .maybeSingle();

    if (ratingError) throw ratingError;

    if (!rating) {
      return noStore(NextResponse.json(
        { error: "找不到这篇影评。" },
        { status: 404 }
      ));
    }

    const { data: likes, error: likesError } = await admin
      .from("rating_likes")
      .select("user_id, created_at")
      .eq("rating_id", ratingId)
      .order("created_at", { ascending: false });

    if (likesError) throw likesError;

    const userIds = [
      ...new Set((likes || []).map((item) => item.user_id)),
    ];

    let members = new Map<
      string,
      { nickname: string; avatar_url: string | null }
    >();

    if (userIds.length > 0) {
      const { data, error } = await admin
        .from("members")
        .select("user_id, nickname, avatar_url")
        .in("user_id", userIds);

      if (error) throw error;

      members = new Map(
        (data || []).map((item) => [
          item.user_id,
          {
            nickname: item.nickname,
            avatar_url: item.avatar_url,
          },
        ])
      );
    }

    const likers = (likes || []).map((item) => {
      const profile = members.get(item.user_id);

      return {
        user_id: item.user_id,
        member_id: item.user_id,
        nickname: profile?.nickname || "未知成员",
        avatar_url: profile?.avatar_url || null,
        created_at: item.created_at,
      };
    });

    return noStore(NextResponse.json({
      count: likers.length,
      liked_by_me: likers.some(
        (item) => item.user_id === member.user_id
      ),
      likers,
    }));
  } catch (error) {
    console.error("Get rating likes error:", error);

    return noStore(NextResponse.json(
      { error: "获取点赞信息失败。" },
      { status: 500 }
    ));
  }
}


// 点赞影评

export async function POST(req: NextRequest, context: Context) {
  try {
    const { id: ratingId } = await context.params;
    const member = await getMember(req);

    if (!member) {
      return noStore(NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      ));
    }

    const admin = supabaseAdmin();

    const { data: rating, error: ratingError } = await admin
      .from("ratings")
      .select("id, user_id")
      .eq("id", ratingId)
      .maybeSingle();

    if (ratingError) throw ratingError;

    if (!rating) {
      return noStore(NextResponse.json(
        { error: "找不到这篇影评。" },
        { status: 404 }
      ));
    }

    const { data: newLike, error: likeError } = await admin
      .from("rating_likes")
      .upsert(
        {
          rating_id: ratingId,
          user_id: member.user_id,
        },
        {
          onConflict: "rating_id,user_id",
          ignoreDuplicates: true,
        }
      )
      .select("id")
      .maybeSingle();

    if (likeError) throw likeError;

    // 只有真正新增点赞时才发送通知
    cacheDeleteByPrefix("profile:");

    if (newLike && rating.user_id !== member.user_id) {
      await notifyLike(
        rating.user_id,
        member.user_id,
        ratingId
      );
    }

    // 返回这次操作后的点赞信息，客户端无需再拉整页数据
    const { count } = await admin
      .from("rating_likes")
      .select("id", { count: "exact", head: true })
      .eq("rating_id", ratingId);

    return noStore(NextResponse.json({
      success: true,
      liked: true,
      count: count ?? 0,
      liked_by_me: true,
    }));
  } catch (error) {
    console.error("Like rating error:", error);

    return noStore(NextResponse.json(
      { error: "点赞失败。" },
      { status: 500 }
    ));
  }
}

// 取消点赞
export async function DELETE(req: NextRequest, context: Context) {
  try {
    const { id: ratingId } = await context.params;
    const member = await getMember(req);

    if (!member) {
      return noStore(NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      ));
    }

    const admin = supabaseAdmin();

    const { error } = await admin
      .from("rating_likes")
      .delete()
      .eq("rating_id", ratingId)
      .eq("user_id", member.user_id);

    if (error) throw error;

    cacheDeleteByPrefix("profile:");

    const { count } = await admin
      .from("rating_likes")
      .select("id", { count: "exact", head: true })
      .eq("rating_id", ratingId);

    return noStore(NextResponse.json({
      success: true,
      liked: false,
      count: count ?? 0,
      liked_by_me: false,
    }));
  } catch (error) {
    console.error("Unlike rating error:", error);

    return noStore(NextResponse.json(
      { error: "取消点赞失败。" },
      { status: 500 }
    ));
  }
}