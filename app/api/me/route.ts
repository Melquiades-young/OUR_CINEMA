import { NextRequest, NextResponse } from "next/server";
import { getMember } from "@/lib/auth";

import { noStore } from "@/lib/api";

export async function GET(req: NextRequest) {
  try {
    const member = await getMember(req);

    if (!member) {
      return noStore(NextResponse.json(
        { nickname: null },
        { status: 401 }
      ));
    }

    return noStore(NextResponse.json({
      user_id: member.user_id,
      nickname: member.nickname,
      role: member.role,
    }));

  } catch (error) {
    console.error("Member verification error:", error);

    return noStore(NextResponse.json(
      { error: "成员身份验证失败。" },
      { status: 500 }
    ));
  }
}