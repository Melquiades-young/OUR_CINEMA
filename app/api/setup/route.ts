
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase-admin";

export async function POST(req: NextRequest) {
  try {
    const { secret, accessToken } = await req.json();

    // 验证初始化密钥
    if (
      !process.env.ADMIN_SETUP_SECRET ||
      secret !== process.env.ADMIN_SETUP_SECRET
    ) {
      return NextResponse.json(
        { error: "初始化密钥不正确。" },
        { status: 401 }
      );
    }

    if (!accessToken) {
      return NextResponse.json(
        { error: "缺少登录凭证。" },
        { status: 400 }
      );
    }

    // 验证 Supabase 用户身份
    const verifier = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false } }
    );

    const { data: userData, error: authError } =
      await verifier.auth.getUser(accessToken);

    if (authError || !userData.user) {
      return NextResponse.json(
        { error: "身份验证失败。" },
        { status: 401 }
      );
    }

    const admin = supabaseAdmin();
    const userId = userData.user.id;

    // 确认当前用户已经加入俱乐部
    const { data: member, error: memberError } = await admin
      .from("members")
      .select("user_id, active, role")
      .eq("user_id", userId)
      .maybeSingle();

    if (memberError) throw memberError;

    if (!member || !member.active) {
      return NextResponse.json(
        { error: "请先加入俱乐部，再初始化管理员身份。" },
        { status: 403 }
      );
    }

    // 检查是否已经存在 owner
    const { data: owners, error: ownerError } = await admin
      .from("members")
      .select("user_id")
      .eq("role", "owner")
      .limit(1);

    if (ownerError) throw ownerError;

    if (owners && owners.length > 0) {
      return NextResponse.json(
        { error: "俱乐部已经完成初始化，不能重复设置 owner。" },
        { status: 409 }
      );
    }

    // 将当前成员设置为 owner
    const { error: updateError } = await admin
      .from("members")
      .update({ role: "owner" })
      .eq("user_id", userId);

    if (updateError) throw updateError;

    return NextResponse.json({
      ok: true,
      message: "俱乐部初始化成功，你现在是 owner。"
    });

  } catch (error) {
    console.error("Setup error:", error);

    return NextResponse.json(
      { error: "初始化失败，请稍后重试。" },
      { status: 500 }
    );
  }
}
