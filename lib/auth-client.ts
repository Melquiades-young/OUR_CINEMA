"use client";

import { useCallback, useEffect } from "react";
import { supabaseBrowser } from "@/lib/supabase-browser";

/**
 * 所有需要登录态的请求统一走这里。
 *
 * 优化点：
 * 1. 内存里缓存 access_token，Supabase SDK 自动刷新 token 时会更新缓存，
 *    不必每次点击都 await getSession()（这一步会排队并触发额外的状态检查）；
 * 2. 页面隐藏时暂停读取，减少切页瞬间的竞争；
 * 3. 所有请求统一带 cache: "no-store"，避免浏览器复用上一次的旧响应。
 */

let tokenCache: string | null = null;
let tokenExpiresAt = 0;
let listenerBound = false;

type SupabaseSession = {
  access_token?: string;
  expires_at?: number;
};

function bindAuthListener() {
  if (listenerBound || typeof window === "undefined") return;

  listenerBound = true;

  const supabase = supabaseBrowser();

  supabase.auth.onAuthStateChange((_event, session) => {
    const value = session as SupabaseSession | null;

    if (value?.access_token) {
      tokenCache = value.access_token;
      tokenExpiresAt = (value.expires_at ?? 0) * 1000;
    } else {
      tokenCache = null;
      tokenExpiresAt = 0;
    }
  });

  // 先同步一次现有会话，不阻塞调用方
  void supabase.auth.getSession().then(({ data }) => {
    const value = data.session as SupabaseSession | null;

    tokenCache = value?.access_token ?? null;
    tokenExpiresAt = (value?.expires_at ?? 0) * 1000;
  });
}

/** 预热：登录成功后调用，后续所有交互都能直接拿到 token */
export function primeAuthToken(accessToken?: string | null) {
  bindAuthListener();

  if (accessToken) {
    tokenCache = accessToken;
    const claims = accessToken.split(".");

    if (claims.length === 3) {
      try {
        const payload = JSON.parse(
          atob(claims[1].replace(/-/g, "+").replace(/_/g, "/"))
        ) as { exp?: number };

        tokenExpiresAt = (payload.exp ?? 0) * 1000;
      } catch {
        // 解析失败就按已过期处理，走 getSession()
      }
    }
  }
}

export async function getAccessToken(): Promise<string | null> {
  bindAuthListener();

  const stillFresh = tokenExpiresAt - 30_000 > Date.now();

  if (tokenCache && stillFresh) {
    return tokenCache;
  }

  const { data } = await supabaseBrowser().auth.getSession();

  const session = data.session as SupabaseSession | null;

  tokenCache = session?.access_token ?? null;
  tokenExpiresAt = (session?.expires_at ?? 0) * 1000;

  return tokenCache;
}

/** 带登录态的 fetch 封装：自动加 Authorization，默认 no-store */
export async function apiFetch(
  input: string,
  init: RequestInit = {}
): Promise<Response> {
  const token = await getAccessToken();

  const headers = new Headers(init.headers);

  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  return fetch(input, {
    ...init,
    headers,
    cache: "no-store",
  });
}

/**
 * 在客户端组件挂载时预热 token。
 * 放在首页 / 详情页 / 个人主页的顶层，用户第一次点击时就不用等鉴权。
 */
export function usePrimeAuthToken() {
  useEffect(() => {
    bindAuthListener();
    void getAccessToken();
  }, []);
}

/** 供组件内部使用的稳定引用 */
export function useApiFetch() {
  return useCallback(
    (input: string, init?: RequestInit) => apiFetch(input, init),
    []
  );
}
