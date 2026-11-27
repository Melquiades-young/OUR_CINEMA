
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase-admin";

export async function POST(req: NextRequest) {
  try {
    const { password, nickname, accessToken } = await req.json();

    if (!password || !nickname || !accessToken) {
      return NextResponse.json(
        { error: "请填写密码和昵称。" },
        { status: 400 }
      );
    }

    if (
      !process.env.CLUB_PASSWORD ||
      password !== process.env.CLUB_PASSWORD
    ) {
      return NextResponse.json(
        { error: "俱乐部密码不正确。" },
        { status: 401 }
      );
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

    const verifier = createClient(url, anon, {
      auth: { persistSession: false }
    });

    const { data: userData, error: authError } =
      await verifier.auth.getUser(accessToken);

    if (authError || !userData.user) {
      return NextResponse.json(
        { error: "身份验证失败，请刷新后重试。" },
        { status: 401 }
      );
    }

    const cleanName = String(nickname).trim();

    if (!cleanName || cleanName.length > 32) {
      return NextResponse.json(
        { error: "昵称长度必须为 1–32 个字符。" },
        { status: 400 }
      );
    }

    const admin = supabaseAdmin();
    const userId = userData.user.id;

    // 检查成员是否已经存在
    const { data: existing, error: lookupError } = await admin
      .from("members")
      .select("user_id, nickname, role, active")
      .eq("user_id", userId)
      .maybeSingle();

    if (lookupError) throw lookupError;

    // 已有成员
    if (existing) {
      if (!existing.active) {
        return NextResponse.json(
          { error: "你的成员资格已被停用，请联系管理员。" },
          { status: 403 }
        );
      }

      // 只更新昵称，不覆盖角色和权限
      const { error: updateError } = await admin
        .from("members")
        .update({ nickname: cleanName })
        .eq("user_id", userId);

      if (updateError) throw updateError;

      return NextResponse.json({
        ok: true,
        nickname: cleanName,
        role: existing.role
      });
    }

    // 新成员：默认普通成员
    const { error: insertError } = await admin
      .from("members")
      .insert({
        user_id: userId,
        nickname: cleanName,
        role: "member",
        active: true
      });

    if (insertError) throw insertError;

    return NextResponse.json({
      ok: true,
      nickname: cleanName,
      role: "member"
    });

  } catch (e: any) {
    console.error("Member entry error:", e);

    return NextResponse.json(
      { error: "服务器发生错误，请稍后重试。" },
      { status: 500 }
    );
  }
}
