
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase-admin";

async function currentMember(req: NextRequest) {
  const token =
    req.headers.get("authorization")?.replace(/^Bearer /, "") ||
    req.cookies.get("sb-access-token")?.value;

  if (!token) return null;

  const verifier = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );

  const { data } = await verifier.auth.getUser(token);
  if (!data.user) return null;

  const { data: member } = await supabaseAdmin()
    .from("members")
    .select("user_id, active, role,nickname")
    .eq("user_id", data.user.id)
    .maybeSingle();

  return member?.active ? member : null;
}

function isAdmin(member: { role: string }) {
  return member.role === "admin" || member.role === "owner";
}

// 获取电影列表
export async function GET(req: NextRequest) {
  const member = await currentMember(req);

  if (!member) {
    return NextResponse.json(
      { error: "请先进入俱乐部。" },
      { status: 401 }
    );
  }

  const { data, error } = await supabaseAdmin()
    .from("films")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(500);

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500 }
    );
  }

  // 批量查询电影添加者的昵称
  const addedByIds = [
    ...new Set(
      (data || [])
        .map((film) => film.added_by)
        .filter((id): id is string => Boolean(id))
    ),
  ];

  const { data: members, error: membersError } = addedByIds.length
    ? await supabaseAdmin()
        .from("members")
        .select("user_id, nickname")
        .in("user_id", addedByIds)
    : { data: [], error: null };

  if (membersError) {
    return NextResponse.json(
      { error: membersError.message },
      { status: 500 }
    );
  }

  const nicknameMap = new Map(
    (members || []).map((m) => [m.user_id, m.nickname])
  );

  const films = (data || []).map((film) => ({
    ...film,
    added_by_nickname: film.added_by
      ? nicknameMap.get(film.added_by) || "未知成员"
      : "未知成员",
    can_edit: isAdmin(member),
    can_delete:
      film.added_by === member.user_id || isAdmin(member),
  }));

  return NextResponse.json({ films });
}

// 添加电影
export async function POST(req: NextRequest) {
  const member = await currentMember(req);

  if (!member) {
    return NextResponse.json(
      { error: "请先进入俱乐部。" },
      { status: 401 }
    );
  }

  try {
    const body = await req.json();
    const title = String(body.title || "").trim().slice(0, 200);

    if (!title) {
      return NextResponse.json(
        { error: "电影名称不能为空。" },
        { status: 400 }
      );
    }

    const payload = {
      title,
      original_title: body.original_title || null,
      year: body.year ? Number(body.year) : null,
      tmdb_id: body.tmdb_id ? Number(body.tmdb_id) : null,
      poster_path: body.poster_path || null,
      overview: body.overview || null,
      director: body.director || null,
      country: body.country || null,
      runtime: body.runtime ? Number(body.runtime) : null,
      added_by: member.user_id,
      status: "to_watch",
    };

    const { data, error } = await supabaseAdmin()
      .from("films")
      .insert(payload)
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") {
        return NextResponse.json(
          { error: "这部电影已经在资料库中了。" },
          { status: 409 }
        );
      }

      return NextResponse.json(
        { error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      film: {
        ...data,
        added_by_nickname: member.nickname || "未知成员",
        can_edit: isAdmin(member),
        can_delete: true,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "电影资料格式不正确。" },
      { status: 400 }
    );
  }
}