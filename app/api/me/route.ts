import { NextRequest, NextResponse } from "next/server";
import { getMember } from "@/lib/auth";

export async function GET(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return NextResponse.json(
        { nickname: null },
        { status: 401 }
      );
    }

    return NextResponse.json({
      user_id: member.user_id,
      nickname: member.nickname,
      role: member.role,
    });

  } catch (error) {
    console.error("Member verification error:", error);

    return NextResponse.json(
      { error: "成员身份验证失败。" },
      { status: 500 }
    );
  }
}