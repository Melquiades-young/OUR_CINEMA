
import { supabaseAdmin } from "@/lib/supabase-admin";

type NotificationType = "like" | "comment" | "reply";

type CreateNotificationParams = {
  recipientUserId: string;
  actorUserId: string;
  type: NotificationType;
  ratingId: string;
  commentId?: string | null;
};

// 通用通知创建函数
async function createNotification({
  recipientUserId,
  actorUserId,
  type,
  ratingId,
  commentId = null,
}: CreateNotificationParams) {
  // 不给自己发送通知
  if (recipientUserId === actorUserId) {
    return { success: true, skipped: true };
  }

  const admin = supabaseAdmin();

  // 点赞通知：同一成员对同一影评只保留一条未读通知
  if (type === "like") {
    const { data: existing, error: checkError } = await admin
      .from("notifications")
      .select("id")
      .eq("recipient_user_id", recipientUserId)
      .eq("actor_user_id", actorUserId)
      .eq("type", "like")
      .eq("rating_id", ratingId)
      .eq("is_read", false)
      .maybeSingle();

    if (checkError) throw checkError;

    if (existing) {
      return { success: true, skipped: true };
    }
  }

  const { error } = await admin.from("notifications").insert({
    recipient_user_id: recipientUserId,
    actor_user_id: actorUserId,
    type,
    rating_id: ratingId,
    comment_id: commentId,
  });

  if (error) throw error;

  return { success: true, skipped: false };
}

// 影评点赞通知
export async function notifyLike(
  recipientUserId: string,
  actorUserId: string,
  ratingId: string
) {
  return createNotification({
    recipientUserId,
    actorUserId,
    type: "like",
    ratingId,
  });
}

// 影评评论通知
export async function notifyComment(
  recipientUserId: string,
  actorUserId: string,
  ratingId: string,
  commentId: string
) {
  return createNotification({
    recipientUserId,
    actorUserId,
    type: "comment",
    ratingId,
    commentId,
  });
}

// 评论或回复的回复通知
export async function notifyReply(
  recipientUserId: string,
  actorUserId: string,
  ratingId: string,
  commentId: string
) {
  return createNotification({
    recipientUserId,
    actorUserId,
    type: "reply",
    ratingId,
    commentId,
  });
}