import { NextRequest } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase-admin";

export type Member = {
  user_id: string;
  nickname: string;
  role: string;
  active: boolean;
};

let verifier: SupabaseClient | null = null;

function getVerifier() {
  if (!verifier) {
    verifier = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
  }
  return verifier;
}

function extractToken(req: NextRequest) {
  return (
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    req.cookies.get("sb-access-token")?.value ||
    null
  );
}

/**
 * 驗證 token 並返回 user id。
 * 優先用 getClaims（非對稱簽名金鑰時在本地驗證，不需要網路往返），
 * 否則（或舊版 supabase-js）退回 getUser。
 */
async function verifyToken(token: string): Promise<string | null> {
  const client = getVerifier();

  const auth = client.auth as unknown as {
    getClaims?: (
      jwt: string
    ) => Promise<{ data: { claims?: { sub?: string } } | null; error: unknown }>;
  };

  if (typeof auth.getClaims === "function") {
    const { data, error } = await auth.getClaims(token);
    if (error || !data?.claims?.sub) return null;
    return data.claims.sub;
  }

  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user.id;
}

// 成員資料短時間記憶體快取，同一個 serverless 實例內可省掉一次資料庫查詢
const MEMBER_TTL_MS = 30_000;
const memberCache = new Map<string, { member: Member | null; at: number }>();

async function loadMember(userId: string): Promise<Member | null> {
  const hit = memberCache.get(userId);

  if (hit && Date.now() - hit.at < MEMBER_TTL_MS) {
    return hit.member;
  }

  const { data, error } = await supabaseAdmin()
    .from("members")
    .select("user_id, nickname, role, active")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) return null;

  const member = data?.active ? (data as Member) : null;
  memberCache.set(userId, { member, at: Date.now() });
  return member;
}

export async function getMember(req: NextRequest): Promise<Member | null> {
  const token = extractToken(req);
  if (!token) return null;

  const userId = await verifyToken(token);
  if (!userId) return null;

  return loadMember(userId);
}

export function isAdmin(member: { role: string }) {
  return member.role === "admin" || member.role === "owner";
}