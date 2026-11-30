import { NextRequest, NextResponse } from "next/server";

/**
 * 所有需要登录的 API 都返回 no-store。
 *
 * 原因：客户端大量 fetch 共用 `/api/...` 路径，浏览器 HTTP 缓存可能把
 * 上一次的响应直接复用（尤其是带 Authorization 头的请求在部分浏览器
 * 与中间层上仍会进缓存），导致「点赞 / 收藏点了没反应」「回到首页还是旧数据」
 * 这类看起来像「慢一拍」的问题。
 */
export function noStore<T extends NextResponse>(response: T): T {
  response.headers.set(
    "Cache-Control",
    "private, no-store, no-cache, must-revalidate, max-age=0"
  );
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Vary", "Authorization");

  return response;
}

export function json(
  body: unknown,
  init?: { status?: number; headers?: Record<string, string> }
) {
  return noStore(
    NextResponse.json(body, {
      status: init?.status ?? 200,
      headers: init?.headers,
    })
  );
}

/** 从请求里取出 access token（Authorization 头或 cookie） */
export function readToken(req: NextRequest) {
  return (
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    req.cookies.get("sb-access-token")?.value ||
    null
  );
}
