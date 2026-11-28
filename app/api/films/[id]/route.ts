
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
    .select("user_id, active, role")
    .eq("user_id", data.user.id)
    .maybeSingle();

  return member?.active ? member : null;
}

function isAdmin(member: { role: string }) {
  return member.role === "admin" || member.role === "owner";
}

type Context = {
  params: Promise<{ id: string }>;
};

async function findFilm(id: string) {
  const { data: film, error } = await supabaseAdmin()
    .from("films")
    .select("id, added_by")
    .eq("id", id)
    .maybeSingle();

  if (error || !film) return null;
  return film;
}

// 获取单部电影资料
export async function GET(req: NextRequest, context: Context) {
  const member = await currentMember(req);

  if (!member) {
    return NextResponse.json(
      { error: "请先进入俱乐部。" },
      { status: 401 }
    );
  }

  const { id } = await context.params;

  const { data: film, error } = await supabaseAdmin()
    .from("films")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500 }
    );
  }

  if (!film) {
    return NextResponse.json(
      { error: "找不到这部电影。" },
      { status: 404 }
    );
  }

  return NextResponse.json({
    film: {
      ...film,
      can_edit: isAdmin(member),
      can_delete:
        film.added_by === member.user_id || isAdmin(member),
    },
  });
}

// 编辑电影资料：仅 Admin 和 Owner
export async function PATCH(req: NextRequest, context: Context) {
  const member = await currentMember(req);

  if (!member) {
    return NextResponse.json(
      { error: "请先进入俱乐部。" },
      { status: 401 }
    );
  }

  if (!isAdmin(member)) {
    return NextResponse.json(
      { error: "只有管理员和 Owner 可以编辑电影资料。" },
      { status: 403 }
    );
  }

  const { id } = await context.params;
  const film = await findFilm(id);

  if (!film) {
    return NextResponse.json(
      { error: "找不到这部电影。" },
      { status: 404 }
    );
  }

  try {
    const body = await req.json();
    const payload: Record<string, string | number | null> = {};

    if ("title" in body) {
      const title = String(body.title || "").trim().slice(0, 200);

      if (!title) {
        return NextResponse.json(
          { error: "电影名称不能为空。" },
          { status: 400 }
        );
      }

      payload.title = title;
    }

    if ("original_title" in body)
      payload.original_title = body.original_title || null;
    if ("year" in body)
      payload.year = body.year ? Number(body.year) : null;
    if ("tmdb_id" in body)
      payload.tmdb_id = body.tmdb_id ? Number(body.tmdb_id) : null;
    if ("poster_path" in body)
      payload.poster_path = body.poster_path || null;
    if ("overview" in body)
      payload.overview = body.overview || null;
    if ("director" in body)
      payload.director = body.director || null;
    if ("country" in body)
      payload.country = body.country || null;
    if ("runtime" in body)
      payload.runtime = body.runtime ? Number(body.runtime) : null;

    if (Object.keys(payload).length === 0) {
      return NextResponse.json(
        { error: "没有提供需要修改的资料。" },
        { status: 400 }
      );
    }

    const { data, error } = await supabaseAdmin()
      .from("films")
      .update(payload)
      .eq("id", id)
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") {
        return NextResponse.json(
          { error: "另一部电影已经使用了这个 TMDB ID。" },
          { status: 409 }
        );
      }

      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      film: {
        ...data,
        can_edit: true,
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

// 删除电影：添加者本人、Admin 或 Owner
export async function DELETE(req: NextRequest, context: Context) {
  const member = await currentMember(req);

  if (!member) {
    return NextResponse.json(
      { error: "请先进入俱乐部。" },
      { status: 401 }
    );
  }

  const { id } = await context.params;
  const film = await findFilm(id);

  if (!film) {
    return NextResponse.json(
      { error: "找不到这部电影。" },
      { status: 404 }
    );
  }

  const allowed =
    film.added_by === member.user_id || isAdmin(member);

  if (!allowed) {
    return NextResponse.json(
      { error: "你只能删除自己添加的电影。" },
      { status: 403 }
    );
  }

  const { error } = await supabaseAdmin()
    .from("films")
    .delete()
    .eq("id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
