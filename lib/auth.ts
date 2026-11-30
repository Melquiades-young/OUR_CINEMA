import { NextRequest } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { cacheDelete, cacheGet, cacheSet, cached } from "@/lib/cache";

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

type JwtClaims = {
  sub?: string;
  exp?: number;
  role?: string;
};

/** 本地解析 JWT payload（不验签，只用来读 sub / exp 做缓存判断） */
function decodeClaims(token: string): JwtClaims | null {
  const parts = token.split(".");

  if (parts.length !== 3) return null;

  try {
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    return JSON.parse(json) as JwtClaims;
  } catch {
    return null;
  }
}

/**
 * 验证 Supabase 登录凭证，返回登录身份 auth_uid。
 * 注意：auth_uid 不等于成员编号 user_id。
 *
 * 优化点：
 * 1. token -> auth_uid 的结果按 token 本身缓存（token 内自带 exp），
 *    同一次页面切换里的多个接口不再各自去 Supabase 验一次签名；
 * 2. 已经成功验过的 token 直接命中缓存，不再发网络请求。
 */
const TOKEN_TTL_MS = 10 * 60_000;

export async function verifyToken(
  token: string
): Promise<string | null> {
  const cacheKey = `auth:token:${token}`;
  const cachedUid = cacheGet<string | null>(cacheKey);

  if (cachedUid !== undefined) {
    return cachedUid;
  }

  const claims = decodeClaims(token);

  // token 已过期，没必要再请求
  if (claims?.exp && claims.exp * 1000 < Date.now()) {
    return null;
  }

  const client = getVerifier();

  const auth = client.auth as unknown as {
    getClaims?: (
      jwt: string
    ) => Promise<{
      data: { claims?: JwtClaims } | null;
      error: unknown;
    }>;
  };

  let authUid: string | null = null;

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

    authUid = data?.claims?.sub ?? null;

    if (!authUid) {
      console.error("[AUTH VERIFY] Missing claims.sub");
      return null;
    }
  } else {
    const { data, error } = await client.auth.getUser(token);

    if (error || !data.user) {
      return null;
    }

    authUid = data.user.id;
  }

  cacheSet(cacheKey, authUid as string);

  return authUid;
}

// 只缓存有效成员，避免登录后短时间内被错误地判断为未登录
const MEMBER_TTL_MS = 60_000;

type MemberRow = {
  user_id: string;
  nickname: string;
  role: string;
  active: boolean;
  avatar_url?: string | null;
};

async function loadMemberByAuthUid(
  authUid: string
): Promise<Member | null> {
  return cached(`auth:member:${authUid}`, MEMBER_TTL_MS, async () => {
    const { data, error } = await supabaseAdmin()
      .from("member_sessions")
      .select("user_id, nickname, role, active, avatar_url")
      .eq("auth_uid", authUid)
      .maybeSingle();

    if (error || !data?.active) {
      return null;
    }

    const row = data as MemberRow;

    const member: Member = {
      user_id: row.user_id,
      nickname: row.nickname,
      role: row.role,
      active: row.active,
      avatar_url: row.avatar_url ?? null,
    };

    return member;
  });
}

export async function getMember(
  req: NextRequest
): Promise<Member | null> {
  const token = extractToken(req);

  if (!token) {
    return null;
  }

  const authUid = await verifyToken(token);

  if (!authUid) {
    return null;
  }

  return loadMemberByAuthUid(authUid);
}

export function isAdmin(member: { role: string }) {
  return member.role === "admin" || member.role === "owner";
}

/** 成员资料（昵称 / 头像）改动后清掉缓存 */
export function invalidateMemberCache(authUid: string) {
  cacheDelete(`auth:member:${authUid}`);
}

export { TOKEN_TTL_MS };
