
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase-admin";

export async function GET(req: NextRequest) {
  try {
    const auth = req.headers.get("authorization");
    const token = auth?.replace(/^Bearer\s+/i, "");

    if (!token) {
      return NextResponse.json(
        { nickname: null },
        { status: 401 }
      );
    }

    const verifier = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false } }
    );

    const { data, error: authError } =
      await verifier.auth.getUser(token);

    if (authError || !data.user) {
      return NextResponse.json(
        { nickname: null },
        { status: 401 }
      );
    }

    const { data: member, error } = await supabaseAdmin()
      .from("members")
      .select("user_id, nickname, role, active")
      .eq("user_id", data.user.id)
      .maybeSingle();

    if (error) throw error;

    if (!member || !member.active) {
      return NextResponse.json(
        { nickname: null },
        { status: 403 }
      );
    }

    return NextResponse.json({
      user_id: member.user_id,
      nickname: member.nickname,
      role: member.role
    });

  } catch (error) {
    console.error("Member verification error:", error);

    return NextResponse.json(
      { error: "成员身份验证失败。" },
      { status: 500 }
    );
  }
}
