
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getMember, extractToken, verifyToken, invalidateMemberCache } from "@/lib/auth";

import { noStore } from "@/lib/api";
import { cacheDeleteByPrefix, cached } from "@/lib/cache";

type RouteContext = {
  params: Promise<{ id: string }>;
};


/** 清掉与某成员相关的所有服务端缓存 */
function clearMemberCaches(memberId: string) {
  cacheDeleteByPrefix(`profile:${memberId}:`);
}

export async function GET(
  req: NextRequest,
  { params }: RouteContext
) {
  try {
    const currentMember = await getMember(req);

    if (!currentMember) {
      return noStore(NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      ));
    }

    const { id } = await params;

    if (!id) {
      return noStore(NextResponse.json(
        { error: "缺少成员 ID。" },
        { status: 400 }
      ));
    }

    const admin = supabaseAdmin();

    /**
     * 性能改造：
     * 1. 之前是「4 个并行 → 等点赞 → 等昵称 → 等电影 → 等收藏电影」共 5 轮串行往返，
     *    RTT 一叠加就是每次切页都要等好几秒；现在压缩成 2 轮；
     * 2. 每轮内部全部并行；
     * 3. 整个结果按成员 ID 缓存 10s，同一次页面切换内的重复请求直接命中。
     */
    const profilePayload = await cached(
      `profile:${id}:${currentMember.user_id}`,
      10_000,
      async () => {
        // —— 第 1 轮：资料 + 影评 + 贡献 + 收藏，全部并行 ——
        const [profileRes, ratingsRes, contributionsRes, favoritesRes] =
          await Promise.all([
            admin
              .from("members")
              .select("user_id, nickname, role, created_at, avatar_url, bio")
              .eq("user_id", id)
              .eq("active", true)
              .maybeSingle(),

            admin
              .from("ratings")
              .select("id, film_id, score, review, created_at, updated_at")
              .eq("user_id", id)
              .not("review", "is", null)
              .neq("review", "")
              .order("updated_at", { ascending: false })
              .limit(100),

            admin
              .from("films")
              .select("id, title, original_title, year, poster_path, director, country")
              .eq("added_by", id)
              .order("created_at", { ascending: false })
              .limit(200),

            admin
              .from("favorites")
              .select("id, film_id, created_at")
              .eq("user_id", id)
              .order("created_at", { ascending: false })
              .limit(200),
          ]);

        if (profileRes.error) throw profileRes.error;
        if (ratingsRes.error) throw ratingsRes.error;
        if (contributionsRes.error) throw contributionsRes.error;
        if (favoritesRes.error) throw favoritesRes.error;

        const profile = profileRes.data;

        if (!profile) return null;

        const ratings = ratingsRes.data || [];
        const contributions = contributionsRes.data || [];
        const favorites = favoritesRes.data || [];

        const ratingIds = ratings.map((item) => item.id);

        const reviewFilmIds = [
          ...new Set(ratings.map((item) => item.film_id)),
        ];

        const favoriteFilmIds = [
          ...new Set(favorites.map((item) => item.film_id)),
        ];

        // —— 第 2 轮：这四组互不依赖，一起发 ——
        const [likesRes, reviewFilmsRes, favoriteFilmsRes] = await Promise.all([
          ratingIds.length
            ? admin
                .from("rating_likes")
                .select("rating_id, user_id, created_at")
                .in("rating_id", ratingIds)
                .order("created_at", { ascending: false })
            : Promise.resolve({ data: [], error: null }),

          reviewFilmIds.length
            ? admin
                .from("films")
                .select("id, title, original_title, year, poster_path, director")
                .in("id", reviewFilmIds)
            : Promise.resolve({ data: [], error: null }),

          favoriteFilmIds.length
            ? admin
                .from("films")
                .select("id, title, original_title, year, poster_path, director")
                .in("id", favoriteFilmIds)
            : Promise.resolve({ data: [], error: null }),
        ]);

        if (likesRes.error) throw likesRes.error;
        if (reviewFilmsRes.error) throw reviewFilmsRes.error;
        if (favoriteFilmsRes.error) throw favoriteFilmsRes.error;

        const likes = likesRes.data || [];

        // 点赞成员资料（昵称 + 头像），和电影资料并行
        const likerUserIds = [...new Set(likes.map((item) => item.user_id))];

        const likerMembersRes = likerUserIds.length
          ? await admin
              .from("members")
              .select("user_id, nickname, avatar_url")
              .in("user_id", likerUserIds)
          : { data: [], error: null };

        if (likerMembersRes.error) throw likerMembersRes.error;

        const likerMembers = new Map(
          (likerMembersRes.data || []).map((item) => [
            item.user_id,
            { nickname: item.nickname, avatar_url: item.avatar_url },
          ])
        );

        const likesByRating = new Map<
          string,
          { rating_id: string; user_id: string; created_at: string }[]
        >();

        for (const like of likes) {
          const current = likesByRating.get(like.rating_id) || [];
          current.push(like);
          likesByRating.set(like.rating_id, current);
        }

        const reviewFilmMap = new Map(
          (reviewFilmsRes.data || []).map((film) => [film.id, film])
        );

        const reviews = ratings
          .map((rating) => {
            const ratingLikes = likesByRating.get(rating.id) || [];

            const likers = ratingLikes.map((like) => {
              const liker = likerMembers.get(like.user_id);

              return {
                user_id: like.user_id,
                nickname: liker?.nickname || "未知成员",
                avatar_url: liker?.avatar_url || null,
                created_at: like.created_at,
              };
            });

            return {
              ...rating,
              film: reviewFilmMap.get(rating.film_id) || null,
              like_count: likers.length,
              liked_by_me: ratingLikes.some(
                (like) => like.user_id === currentMember.user_id
              ),
              likers,
            };
          })
          .filter((rating) => rating.film !== null);

        const favoriteFilmMap = new Map(
          (favoriteFilmsRes.data || []).map((film) => [film.id, film])
        );

        const favoriteList = favorites
          .map((favorite) => ({
            ...favorite,
            film: favoriteFilmMap.get(favorite.film_id) || null,
          }))
          .filter((favorite) => favorite.film !== null);

        return {
          profile,
          reviews,
          contributions,
          contribution_count: contributions.length,
          favorites: favoriteList,
          favorite_count: favoriteList.length,
        };
      }
    );

    if (!profilePayload) {
      return noStore(NextResponse.json(
        { error: "成员不存在或已停用。" },
        { status: 404 }
      ));
    }

    return noStore(NextResponse.json({
  ...profilePayload,
  current_user_id: currentMember.user_id,
  current_user: {
    user_id: currentMember.user_id,
    nickname: currentMember.nickname,
    avatar_url: currentMember.avatar_url ?? null,
  },
}));
  } catch (error) {
    console.error("Get member profile error:", error);

    return noStore(NextResponse.json(
      { error: "获取个人主页失败。" },
      { status: 500 }
    ));
  }
}


export async function PATCH(
  req: NextRequest,
  { params }: RouteContext
) {
  try {
    const currentMember = await getMember(req);

    if (!currentMember) {
      return noStore(NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      ));
    }

    const { id } = await params;

    // 只能修改自己的个人资料
    if (currentMember.user_id !== id) {
      return noStore(NextResponse.json(
        { error: "你没有权限修改该成员的资料。" },
        { status: 403 }
      ));
    }

    const body = await req.json();
    const nickname = String(body.nickname ?? "").trim();
    const bio = String(body.bio ?? "").trim();
    const avatar_url =
      body.avatar_url === null ? null : String(body.avatar_url ?? "").trim();

    if (!nickname || nickname.length > 32) {
      return noStore(NextResponse.json(
        { error: "昵称不能为空，且不能超过 32 个字符。" },
        { status: 400 }
      ));
    }

    if (bio.length > 500) {
      return noStore(NextResponse.json(
        { error: "个人简介不能超过 500 个字符。" },
        { status: 400 }
      ));
    }

    if (
      avatar_url &&
      (!avatar_url.startsWith("https://") ||
        !avatar_url.includes("/storage/v1/object/public/avatars/"))
    ) {
      return noStore(NextResponse.json(
        { error: "头像地址无效。" },
        { status: 400 }
      ));
    }

    const admin = supabaseAdmin();

    const { data: profile, error } = await admin
      .from("members")
      .update({
        nickname,
        bio: bio || null,
        avatar_url,
      })
      .eq("user_id", id)
      .eq("active", true)
      .select("user_id, nickname, role, created_at, avatar_url, bio")
      .maybeSingle();

    if (error) throw error;

    if (!profile) {
      return noStore(NextResponse.json(
        { error: "成员不存在或已停用。" },
        { status: 404 }
      ));
    }

    // 资料变了：清掉主页缓存与成员缓存，避免其他地方还显示旧昵称/头像
    clearMemberCaches(id);

    const token = extractToken(req);

    if (token) {
      const authUid = await verifyToken(token);

      if (authUid) invalidateMemberCache(authUid);
    }

    return noStore(NextResponse.json({ profile }));
  } catch (error) {
    console.error("Update member profile error:", error);

    return noStore(NextResponse.json(
      { error: "更新个人资料失败。" },
      { status: 500 }
    ));
  }
}