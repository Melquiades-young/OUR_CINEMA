
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getMember } from "@/lib/auth";

import { noStore } from "@/lib/api";

// 获取当前成员的通知列表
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

    // 同时获取最近通知和未读数量
    const [notificationsRes, unreadRes] = await Promise.all([
      admin
        .from("notifications")
        .select("*")
        .eq("recipient_user_id", member.user_id)
        .order("created_at", { ascending: false })
        .limit(50),

      admin
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("recipient_user_id", member.user_id)
        .eq("is_read", false),
    ]);

    if (notificationsRes.error) throw notificationsRes.error;
    if (unreadRes.error) throw unreadRes.error;

    const notifications = notificationsRes.data || [];

    if (notifications.length === 0) {
      return noStore(NextResponse.json({
        notifications: [],
        unread_count: unreadRes.count || 0,
      }));
    }

    // 收集需要查询的成员、影评和评论 ID
    const actorIds = [
      ...new Set(notifications.map((item) => item.actor_user_id)),
    ];

    const ratingIds = [
      ...new Set(notifications.map((item) => item.rating_id)),
    ];

    const commentIds = [
      ...new Set(
        notifications
          .map((item) => item.comment_id)
          .filter((id): id is string => Boolean(id))
      ),
    ];

    // 查询通知相关资料
    const [membersRes, ratingsRes, commentsRes] = await Promise.all([
      admin
        .from("members")
        .select("user_id, nickname, avatar_url")
        .in("user_id", actorIds),

      admin
        .from("ratings")
        .select("id, film_id")
        .in("id", ratingIds),

      commentIds.length > 0
        ? admin
            .from("rating_comments")
            .select("id, content, is_deleted")
            .in("id", commentIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (membersRes.error) throw membersRes.error;
    if (ratingsRes.error) throw ratingsRes.error;
    if (commentsRes.error) throw commentsRes.error;

    const members = new Map(
      (membersRes.data || []).map((item) => [item.user_id, item])
    );

    const ratings = new Map(
      (ratingsRes.data || []).map((item) => [item.id, item])
    );

    const comments = new Map(
      (commentsRes.data || []).map((item) => [item.id, item])
    );

    const filmIds = [
      ...new Set(
        (ratingsRes.data || []).map((item) => item.film_id)
      ),
    ];

    const filmsRes =
      filmIds.length > 0
        ? await admin
            .from("films")
            .select("id, title, poster_path")
            .in("id", filmIds)
        : { data: [], error: null };

    if (filmsRes.error) throw filmsRes.error;

    const films = new Map(
      (filmsRes.data || []).map((item) => [item.id, item])
    );

    // 组装通知数据
    const result = notifications.map((item) => {
      const actor = members.get(item.actor_user_id);
      const rating = ratings.get(item.rating_id);
      const comment = item.comment_id
        ? comments.get(item.comment_id)
        : null;

      const film = rating
        ? films.get(rating.film_id)
        : null;

      return {
        ...item,
        actor: {
          user_id: item.actor_user_id,
          nickname: actor?.nickname || "未知成员",
          avatar_url: actor?.avatar_url || null,
        },
        film: film || null,
        comment_preview: comment
          ? comment.is_deleted
            ? "该评论已删除"
            : comment.content
          : null,
      };
    });

    return noStore(NextResponse.json({
      notifications: result,
      unread_count: unreadRes.count || 0,
    }));
  } catch (error) {
    console.error("Get notifications error:", error);

    return noStore(NextResponse.json(
      { error: "获取通知失败。" },
      { status: 500 }
    ));
  }
}


// 标记通知为已读
export async function PATCH(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return noStore(NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      ));
    }

    const body = await req.json();
    const admin = supabaseAdmin();

    // 全部标记为已读
    if (body.mark_all === true) {
      const { error } = await admin
        .from("notifications")
        .update({ is_read: true })
        .eq("recipient_user_id", member.user_id)
        .eq("is_read", false);

      if (error) throw error;

      return noStore(NextResponse.json({
        success: true,
        marked_all: true,
      }));
    }

    // 标记单条通知为已读
    const notificationId =
      typeof body.notification_id === "string"
        ? body.notification_id.trim()
        : "";

    if (!notificationId) {
      return noStore(NextResponse.json(
        { error: "缺少通知 ID。" },
        { status: 400 }
      ));
    }

    const { error } = await admin
      .from("notifications")
      .update({ is_read: true })
      .eq("id", notificationId)
      .eq("recipient_user_id", member.user_id);

    if (error) throw error;

    return noStore(NextResponse.json({
      success: true,
      marked_all: false,
    }));
  } catch (error) {
    console.error("Update notification error:", error);

    return noStore(NextResponse.json(
      { error: "更新通知状态失败。" },
      { status: 500 }
    ));
  }
}