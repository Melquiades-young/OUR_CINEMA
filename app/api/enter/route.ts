
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase-admin";

import { noStore } from "@/lib/api";

type Member = {
  user_id: string;
  nickname: string;
  role: string;
  active: boolean;
};

function errorResponse(message: string, status: number) {
  return noStore(NextResponse.json({ error: message }, { status }));
}

export async function POST(req: NextRequest) {
  try {
    const { password, nickname, accessToken } = await req.json();

    if (!password || !nickname || !accessToken) {
      return errorResponse("请填写密码和昵称。", 400);
    }

    if (
      !process.env.CLUB_PASSWORD ||
      password !== process.env.CLUB_PASSWORD
    ) {
      return errorResponse("俱乐部密码不正确。", 401);
    }

    const cleanName = String(nickname).trim();

    if (!cleanName || cleanName.length > 32) {
      return errorResponse("昵称长度必须为 1–32 个字符。", 400);
    }

    // 1. Verify the Supabase Auth identity.
    const verifier = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      }
    );

    const { data: userData, error: authError } =
      await verifier.auth.getUser(accessToken);

    if (authError || !userData.user) {
      return errorResponse("身份验证失败，请刷新后重试。", 401);
    }

    const authUid = userData.user.id;
    const admin = supabaseAdmin();

    // 2. Check whether this Auth UID already has a member mapping.
    const { data: existingLink, error: linkLookupError } = await admin
      .from("auth_links")
      .select("member_id")
      .eq("auth_uid", authUid)
      .maybeSingle();

    if (linkLookupError) throw linkLookupError;

    let member: Member | null = null;

    if (existingLink) {
      // Existing Auth identity: always use its established member.
      const { data, error } = await admin
        .from("members")
        .select("user_id, nickname, role, active")
        .eq("user_id", existingLink.member_id)
        .maybeSingle();

      if (error) throw error;
      member = data as Member | null;

      if (!member) {
        throw new Error("Auth mapping points to a missing member.");
      }

      if (!member.active) {
        return errorResponse(
          "你的成员资格已被停用，请联系管理员。",
          403
        );
      }

      // A linked identity may update its member's nickname.
      /*if (member.nickname !== cleanName) {
        const { data: updated, error: updateError } = await admin
          .from("members")
          .update({ nickname: cleanName })
          .eq("user_id", member.user_id)
          .select("user_id, nickname, role, active")
          .single();

        if (updateError) {
          if (updateError.code === "23505") {
            return errorResponse("这个昵称已被其他成员使用。", 409);
          }
          throw updateError;
        }

        member = updated as Member;
      }*/
    } else {
      // 3. Find an existing member by case-insensitive nickname.

      const { data: existingMember, error: memberLookupError } =
        await admin
          .from("members")
          .select("user_id, nickname, role, active")
          .eq("nickname", cleanName)
          .maybeSingle();

      if (memberLookupError) throw memberLookupError;

      if (existingMember) {
        member = existingMember as Member;
      } else {
        // 4. Create a new independent member ID.
        const { data: created, error: createError } = await admin
          .from("members")
          .insert({
            nickname: cleanName,
            role: "member",
            active: true,
          })
          .select("user_id, nickname, role, active")
          .single();

        if (createError) {
          // Another request may have created this nickname concurrently.
          if (createError.code === "23505") {
            const { data: concurrentMember, error: retryError } =
              await admin
                .from("members")
                .select("user_id, nickname, role, active")
                .eq("nickname", cleanName)
                .maybeSingle();

            if (retryError) throw retryError;
            if (!concurrentMember) throw createError;

            member = concurrentMember as Member;
            if (!member.active) {
  return errorResponse(
    "你的成员资格已被停用，请联系管理员。",
    403
  );
}
          } else {
            throw createError;
          }
        } else {
          member = created as Member;
        }
      }

      if (!member) {
        throw new Error("Unable to resolve member identity.");
      }

      if (!member.active) {
        return errorResponse(
          "你的成员资格已被停用，请联系管理员。",
          403
        );
      }

      // 5. Link this Auth identity to the resolved member.
      const { error: insertLinkError } = await admin
        .from("auth_links")
        .insert({
          auth_uid: authUid,
          member_id: member.user_id,
        });

      if (insertLinkError) {
        // Handle a concurrent request for the same Auth identity.
        if (insertLinkError.code === "23505") {
          const { data: concurrentLink, error: retryError } =
            await admin
              .from("auth_links")
              .select("member_id")
              .eq("auth_uid", authUid)
              .maybeSingle();

          if (retryError) throw retryError;
          if (!concurrentLink) throw insertLinkError;

          const { data: concurrentMember, error: memberError } =
            await admin
              .from("members")
              .select("user_id, nickname, role, active")
              .eq("user_id", concurrentLink.member_id)
              .maybeSingle();

          if (memberError) throw memberError;
          if (!concurrentMember) {
            throw new Error("Concurrent Auth mapping has no member.");
          }

          member = concurrentMember as Member;
        } else {
          throw insertLinkError;
        }
      }
    }

    if (!member) {
      throw new Error("Member resolution failed.");
    }

    return noStore(NextResponse.json({
      ok: true,
      nickname: member.nickname,
      role: member.role,
    }));
  } catch (e: unknown) {
    console.error("Member entry error:", e);

    return noStore(NextResponse.json(
      { error: "服务器发生错误，请稍后重试。" },
      { status: 500 }
    ));
  }
}