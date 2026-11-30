
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getMember } from "@/lib/auth";
import { noStore } from "@/lib/api";

import {
  notifyComment,
  notifyReply,
} from "@/lib/notifications";

type Context = {
  params: Promise<{ id: string }>;
};

// 获取某篇影评下的全部评论和回复
export async function GET(req: NextRequest, context: Context) {
  const startTime = Date.now();

  try {
    const { id: ratingId } = await context.params;
    const member = await getMember(req);
    console.log("[COMMENTS TIMING] auth:", Date.now() - startTime, "ms");

    if (!member) {
      return noStore(NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      ));
    }

    const admin = supabaseAdmin();

    // 确认影评存在
    const { data: rating, error: ratingError } = await admin
      .from("ratings")
      .select("id, user_id")
      .eq("id", ratingId)
      .maybeSingle();

    if (ratingError) throw ratingError;

    console.log(
    "[COMMENTS TIMING] rating lookup:",
    Date.now() - startTime,
    "ms"
    );

    if (!rating) {
      return noStore(NextResponse.json(
        { error: "找不到这篇影评。" },
        { status: 404 }
      ));
    }

    // 获取全部评论，按发表时间排序
    const { data: comments, error: commentsError } = await admin
      .from("rating_comments")
      .select("*")
      .eq("rating_id", ratingId)
      .order("created_at", { ascending: true });

    if (commentsError) throw commentsError;

    console.log(
    "[COMMENTS TIMING] comments query:",
     Date.now() - startTime,
     "ms"
    );

    const userIds = [
      ...new Set((comments || []).map((item) => item.user_id)),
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

      console.log(
        "[COMMENTS TIMING] members query:",
        Date.now() - startTime,
        "ms"
        );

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

    const result = (comments || []).map((item) => {
      const author = members.get(item.user_id);

      return {
  ...item,
  content: item.is_deleted ? "该评论已删除" : item.content,
  nickname: author?.nickname || "未知成员",
  avatar_url: author?.avatar_url || null,
  member_id: item.user_id,
  is_mine: item.user_id === member.user_id,
  is_deleted: item.is_deleted,
};
    });

    return noStore(NextResponse.json({
  comments: result,
  count: result.filter((comment) => !comment.is_deleted).length,
}));
  } catch (error) {
    console.error("Get rating comments error:", error);

    return noStore(NextResponse.json(
      { error: "获取评论失败。" },
      { status: 500 }
    ));
  }
}


// 发表新评论或回复

// 发表新评论或回复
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

    const body = await req.json();
    const content =
      typeof body.content === "string" ? body.content.trim() : "";
    const parentId =
      typeof body.parent_id === "string" && body.parent_id.trim()
        ? body.parent_id.trim()
        : null;

    if (!content) {
      return noStore(NextResponse.json(
        { error: "评论内容不能为空。" },
        { status: 400 }
      ));
    }

    if (content.length > 5000) {
      return noStore(NextResponse.json(
        { error: "评论不能超过 5000 个字符。" },
        { status: 400 }
      ));
    }

    const admin = supabaseAdmin();

    // 确认影评存在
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

    // 如果是回复，确认父评论存在并取得作者 ID
    let parentUserId: string | null = null;

    if (parentId) {
      const { data: parent, error: parentError } = await admin
        .from("rating_comments")
        .select("id, user_id")
        .eq("id", parentId)
        .eq("rating_id", ratingId)
        .maybeSingle();

      if (parentError) throw parentError;

      if (!parent) {
        return noStore(NextResponse.json(
          { error: "找不到要回复的评论。" },
          { status: 404 }
        ));
      }

      parentUserId = parent.user_id;
    }

    // 创建评论或回复
    const { data: comment, error: insertError } = await admin
      .from("rating_comments")
      .insert({
        rating_id: ratingId,
        user_id: member.user_id,
        parent_id: parentId,
        content,
      })
      .select("*")
      .single();

    if (insertError) throw insertError;

    // 使用统一通知服务
    try {
      if (parentId && parentUserId) {
        // 回复某条评论或回复：通知被回复者
        await notifyReply(
          parentUserId,
          member.user_id,
          ratingId,
          comment.id
        );
      } else {
        // 直接评论影评：通知影评作者
        await notifyComment(
          rating.user_id,
          member.user_id,
          ratingId,
          comment.id
        );
      }
    } catch (notificationError) {
      // 通知失败不影响评论本身成功
      console.error(
        "Create comment notification error:",
        notificationError
      );
    }

    return noStore(NextResponse.json({
      comment: {
        ...comment,
        nickname: member.nickname,
        avatar_url: member.avatar_url || null,
        member_id: member.user_id,
        is_mine: true,
      },
    }));
  } catch (error) {
    console.error("Create rating comment error:", error);

    return noStore(NextResponse.json(
      { error: "发表评论失败。" },
      { status: 500 }
    ));
  }
}

// 删除自己发表的评论或回复（软删除）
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

    const body = await req.json();
    const commentId =
      typeof body.comment_id === "string"
        ? body.comment_id.trim()
        : "";

    if (!commentId) {
      return noStore(NextResponse.json(
        { error: "缺少评论 ID。" },
        { status: 400 }
      ));
    }

    const admin = supabaseAdmin();

    // 确认评论存在，且属于当前影评
    const { data: comment, error: commentError } = await admin
      .from("rating_comments")
      .select("id, user_id, is_deleted")
      .eq("id", commentId)
      .eq("rating_id", ratingId)
      .maybeSingle();

    if (commentError) throw commentError;

    if (!comment) {
      return noStore(NextResponse.json(
        { error: "找不到这条评论。" },
        { status: 404 }
      ));
    }

    // 只能删除自己发表的评论
    if (comment.user_id !== member.user_id) {
      return noStore(NextResponse.json(
        { error: "你只能删除自己发表的评论。" },
        { status: 403 }
      ));
    }

    if (comment.is_deleted) {
      return noStore(NextResponse.json({
        success: true,
        message: "这条评论已经删除。",
      }));
    }

    // 软删除：保留评论记录和所有回复
    const { error: updateError } = await admin
      .from("rating_comments")
      .update({ is_deleted: true })
      .eq("id", commentId)
      .eq("rating_id", ratingId);

    if (updateError) throw updateError;

    return noStore(NextResponse.json({
      success: true,
      message: "评论已删除。",
    }));
  } catch (error) {
    console.error("Delete rating comment error:", error);

    return noStore(NextResponse.json(
      { error: "删除评论失败。" },
      { status: 500 }
    ));
  }
}