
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

// 获取某部电影的评论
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

    const { data: comments, error } = await admin
      .from("comments")
      .select("*")
      .eq("film_id", filmId)
      .order("created_at", { ascending: true });

    if (error) throw error;

    const userIds = [...new Set(
      (comments || []).map((item) => item.user_id)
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

    const result = (comments || []).map((item) => ({
      ...item,
      nickname: memberMap.get(item.user_id) || "Unknown",
      is_mine: item.user_id === member.user_id,
      can_manage: ["owner", "admin"].includes(member.role)
    }));

    return NextResponse.json({ comments: result });

  } catch (error) {
    console.error("Get comments error:", error);

    return NextResponse.json(
      { error: "获取评论失败。" },
      { status: 500 }
    );
  }
}

// 发布评论或回复
export async function POST(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      );
    }

    const {
      film_id,
      body,
      parent_id,
      contains_spoilers
    } = await req.json();

    const cleanBody = typeof body === "string" ? body.trim() : "";

    if (!film_id || !cleanBody) {
      return NextResponse.json(
        { error: "请填写评论内容。" },
        { status: 400 }
      );
    }

    if (cleanBody.length > 5000) {
      return NextResponse.json(
        { error: "评论不能超过 5000 个字符。" },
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

    if (parent_id) {
      const { data: parent, error: parentError } = await admin
        .from("comments")
        .select("id, film_id, parent_id")
        .eq("id", parent_id)
        .maybeSingle();

      if (parentError) throw parentError;

      if (!parent || parent.film_id !== film_id) {
        return NextResponse.json(
          { error: "回复的评论不存在或不属于这部电影。" },
          { status: 400 }
        );
      }
    }

    const { data: comment, error } = await admin
      .from("comments")
      .insert({
        film_id,
        user_id: member.user_id,
        parent_id: parent_id || null,
        body: cleanBody,
        contains_spoilers: Boolean(contains_spoilers)
      })
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({
      ok: true,
      comment: {
        ...comment,
        nickname: member.nickname,
        is_mine: true,
        can_manage: ["owner", "admin"].includes(member.role)
      }
    });

  } catch (error) {
    console.error("Create comment error:", error);

    return NextResponse.json(
      { error: "发布评论失败。" },
      { status: 500 }
    );
  }
}

// 修改或删除评论
export async function PATCH(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      );
    }

    const { id, body, contains_spoilers } = await req.json();

    if (!id || typeof body !== "string" || !body.trim()) {
      return NextResponse.json(
        { error: "请填写评论内容。" },
        { status: 400 }
      );
    }

    const cleanBody = body.trim();

    if (cleanBody.length > 5000) {
      return NextResponse.json(
        { error: "评论不能超过 5000 个字符。" },
        { status: 400 }
      );
    }

    const admin = supabaseAdmin();

    const { data: existing, error: findError } = await admin
      .from("comments")
      .select("id, user_id")
      .eq("id", id)
      .maybeSingle();

    if (findError) throw findError;

    if (!existing) {
      return NextResponse.json(
        { error: "评论不存在。" },
        { status: 404 }
      );
    }

    const canManage = ["owner", "admin"].includes(member.role);

    if (existing.user_id !== member.user_id && !canManage) {
      return NextResponse.json(
        { error: "你没有权限修改这条评论。" },
        { status: 403 }
      );
    }

    const { data: comment, error } = await admin
      .from("comments")
      .update({
        body: cleanBody,
        contains_spoilers: Boolean(contains_spoilers),
        updated_at: new Date().toISOString()
      })
      .eq("id", id)
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({ ok: true, comment });

  } catch (error) {
    console.error("Update comment error:", error);

    return NextResponse.json(
      { error: "修改评论失败。" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      );
    }

    const { id } = await req.json();

    if (!id) {
      return NextResponse.json(
        { error: "缺少评论 ID。" },
        { status: 400 }
      );
    }

    const admin = supabaseAdmin();

    const { data: existing, error: findError } = await admin
      .from("comments")
      .select("id, user_id")
      .eq("id", id)
      .maybeSingle();

    if (findError) throw findError;

    if (!existing) {
      return NextResponse.json(
        { error: "评论不存在。" },
        { status: 404 }
      );
    }

    const canManage = ["owner", "admin"].includes(member.role);

    if (existing.user_id !== member.user_id && !canManage) {
      return NextResponse.json(
        { error: "你没有权限删除这条评论。" },
        { status: 403 }
      );
    }

    const { error } = await admin
      .from("comments")
      .delete()
      .eq("id", id);

    if (error) throw error;

    return NextResponse.json({ ok: true });

  } catch (error) {
    console.error("Delete comment error:", error);

    return NextResponse.json(
      { error: "删除评论失败。" },
      { status: 500 }
    );
  }
}
