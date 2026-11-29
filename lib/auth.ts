
import { NextRequest } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase-admin";

export type Member = {
  /** 成员编号：一个昵称对应唯一的 user_id */
  user_id: string;
  nickname: string;
  role: string;
  active: boolean;
  avatar_url?: string | null;
};

let verifier: SupabaseClient | null = null;

function getVerifier() {
  if (!verifier) {
    verifier = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      }
    );
  }

  return verifier;
}

export function extractToken(req: NextRequest) {
  return (
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    req.cookies.get("sb-access-token")?.value ||
    null
  );
}

/**
 * 验证 Supabase 登录凭证，返回登录身份 auth_uid。
 * 注意：auth_uid 不等于成员编号 user_id。
 */
export async function verifyToken(
  token: string
): Promise<string | null> {
  const client = getVerifier();

  const auth = client.auth as unknown as {
    getClaims?: (
      jwt: string
    ) => Promise<{
      data: { claims?: { sub?: string } } | null;
      error: unknown;
    }>;
  };

  if (typeof auth.getClaims === "function") {
    const { data, error } = await auth.getClaims(token);

if (error) {
  const details = error as {
    name?: string;
    message?: string;
    code?: string;
    status?: number;
  };

  console.error("[AUTH VERIFY getClaims ERROR]", {
    name: details.name,
    message: details.message,
    code: details.code,
    status: details.status,
  });

  return null;
}

if (!data?.claims?.sub) {
  console.error("[AUTH VERIFY] Missing claims.sub");
  return null;
}

    return data.claims.sub;
  }

  const { data, error } = await client.auth.getUser(token);

  if (error || !data.user) {
    return null;
  }

  return data.user.id;
}

// 只缓存有效成员，避免登录后短时间内被错误地判断为未登录
const MEMBER_TTL_MS = 30_000;

const memberCache = new Map<
  string,
  { member: Member; at: number }
>();


async function loadMemberByAuthUid(
  authUid: string
): Promise<Member | null> {
  const hit = memberCache.get(authUid);

  if (hit && Date.now() - hit.at < MEMBER_TTL_MS) {
    return hit.member;
  }

  const { data, error } = await supabaseAdmin()
    .from("member_sessions")
    .select("user_id, nickname, role, active")
    .eq("auth_uid", authUid)
    .maybeSingle();

  if (error || !data?.active) {
    return null;
  }

  // 根据成员 user_id 获取头像
  const { data: profile, error: profileError } = await supabaseAdmin()
    .from("members")
    .select("avatar_url")
    .eq("user_id", data.user_id)
    .maybeSingle();

  if (profileError) {
    console.error("Load member avatar error:", profileError);
  }

  const member: Member = {
    ...(data as Member),
    avatar_url: profile?.avatar_url ?? null,
  };

  memberCache.set(authUid, {
    member,
    at: Date.now(),
  });

  return member;
}

export async function getMember(
  req: NextRequest
): Promise<Member | null> {
  const start = performance.now();

  const token = extractToken(req);

  if (!token) {
    console.log("[AUTH TIMING] No token");
    return null;
  }

  const verifyStart = performance.now();
  const authUid = await verifyToken(token);
  const verifyTime = performance.now() - verifyStart;

  if (!authUid) {
    console.log("[AUTH TIMING]", {
      verify: Math.round(verifyTime),
      result: "invalid token",
    });
    return null;
  }

  const memberStart = performance.now();
  const member = await loadMemberByAuthUid(authUid);
  const memberTime = performance.now() - memberStart;

  console.log("[AUTH TIMING]", {
    verify: Math.round(verifyTime),
    memberLookup: Math.round(memberTime),
    total: Math.round(performance.now() - start),
  });

  return member;
}

export function isAdmin(member: { role: string }) {
  return member.role === "admin" || member.role === "owner";
}