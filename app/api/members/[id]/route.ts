
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getMember } from "@/lib/auth";

type RouteContext = {
  params: Promise<{ id: string }>;
};

async function timed<T>(
  label: string,
  query: PromiseLike<T>
): Promise<T> {
  const start = performance.now();
  const result = await query;

  console.log(
    `[PROFILE TIMING] ${label}: ${Math.round(performance.now() - start)}ms`
  );

  return result;
}

export async function GET(
  req: NextRequest,
  { params }: RouteContext
) {
  try {
    const currentMember = await getMember(req);

    if (!currentMember) {
      return NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      );
    }

    const { id } = await params;

    if (!id) {
      return NextResponse.json(
        { error: "缺少成员 ID。" },
        { status: 400 }
      );
    }

    const admin = supabaseAdmin();

    // 1. 先确认成员存在
    // 1. 四组基础数据同时查询
const [
  { data: profile, error: profileError },
  { data: ratings, error: ratingsError },
  { data: contributions, error: contributionsError },
  { data: favorites, error: favoritesError },
] = await Promise.all([
  timed(
    "profile",
    admin
      .from("members")
      .select("user_id, nickname, role, created_at, avatar_url, bio")
      .eq("user_id", id)
      .eq("active", true)
      .maybeSingle()
  ),

  timed(
    "ratings",
    admin
      .from("ratings")
      .select("id, film_id, score, review, created_at, updated_at")
      .eq("user_id", id)
      .not("review", "is", null)
      .neq("review", "")
      .order("updated_at", { ascending: false })
  ),

  timed(
    "contributions",
    admin
      .from("films")
      .select("id, title, original_title, year, poster_path, director, country")
      .eq("added_by", id)
      .order("created_at", { ascending: false })
  ),

  timed(
    "favorites",
    admin
      .from("favorites")
      .select("id, film_id, created_at")
      .eq("user_id", id)
      .order("created_at", { ascending: false })
  ),
]);

if (profileError) throw profileError;
if (ratingsError) throw ratingsError;
if (contributionsError) throw contributionsError;
if (favoritesError) throw favoritesError;

if (!profile) {
  return NextResponse.json(
    { error: "成员不存在或已停用。" },
    { status: 404 }
  );
}

    // 2. 影评、添加记录、收藏同时查询

    // 3. 整理影评和收藏涉及的电影 ID
    const reviewFilmIds = [
      ...new Set((ratings || []).map((item) => item.film_id)),
    ];

    const favoriteFilmIds = [
      ...new Set((favorites || []).map((item) => item.film_id)),
    ];

    // 当前个人主页访问者的点赞信息
const ratingIds = (ratings || []).map((item) => item.id);

let likes: {
  rating_id: string;
  user_id: string;
  created_at: string;
}[] = [];

if (ratingIds.length > 0) {
  const { data, error } = await timed(
    "ratingLikes",
    admin
      .from("rating_likes")
      .select("rating_id, user_id, created_at")
      .in("rating_id", ratingIds)
      .order("created_at", { ascending: false })
  );

  if (error) throw error;

  likes = data || [];
}

// 批量获取点赞成员的昵称和头像
const likerUserIds = [
  ...new Set(likes.map((item) => item.user_id)),
];

let likerMembers = new Map<
  string,
  { nickname: string; avatar_url: string | null }
>();

if (likerUserIds.length > 0) {
  const { data, error } = await admin
    .from("members")
    .select("user_id, nickname, avatar_url")
    .in("user_id", likerUserIds);

  if (error) throw error;

  likerMembers = new Map(
    (data || []).map((item) => [
      item.user_id,
      {
        nickname: item.nickname,
        avatar_url: item.avatar_url,
      },
    ])
  );
}

    // 4. 两组电影资料同时查询
type FilmInfo = {
  id: string;
  title: string | null;
  original_title: string | null;
  year: number | null;
  poster_path: string | null;
  director: string | null;
};

let reviewFilms: FilmInfo[] = [];
let reviewFilmsError: unknown = null;

let favoriteFilms: FilmInfo[] = [];
let favoriteFilmsError: unknown = null;

if (reviewFilmIds.length > 0) {
  const result = await timed(
    "reviewFilms",
    admin
      .from("films")
      .select("id, title, original_title, year, poster_path, director")
      .in("id", reviewFilmIds)
  );

  reviewFilms = result.data || [];
  reviewFilmsError = result.error;
} else {
  console.log("[PROFILE TIMING] reviewFilms: skipped (0ms)");
}

if (favoriteFilmIds.length > 0) {
  const result = await timed(
    "favoriteFilms",
    admin
      .from("films")
      .select("id, title, original_title, year, poster_path, director")
      .in("id", favoriteFilmIds)
  );

  favoriteFilms = result.data || [];
  favoriteFilmsError = result.error;
} else {
  console.log("[PROFILE TIMING] favoriteFilms: skipped (0ms)");
}

    if (reviewFilmsError) throw reviewFilmsError;
    if (favoriteFilmsError) throw favoriteFilmsError;

    // 5. 组装影评
    const reviewFilmMap = new Map(
      (reviewFilms || []).map((film) => [film.id, film])
    );

    // 按影评 ID 整理点赞记录
const likesByRating = new Map<
  string,
  typeof likes
>();

for (const like of likes) {
  const current = likesByRating.get(like.rating_id) || [];
  current.push(like);
  likesByRating.set(like.rating_id, current);
}

const reviews = (ratings || [])
  .map((rating) => {
    const ratingLikes = likesByRating.get(rating.id) || [];

    const likers = ratingLikes.map((like) => {
      const profile = likerMembers.get(like.user_id);

      return {
        user_id: like.user_id,
        nickname: profile?.nickname || "未知成员",
        avatar_url: profile?.avatar_url || null,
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

    // 6. 组装收藏
    const favoriteFilmMap = new Map(
      (favoriteFilms || []).map((film) => [film.id, film])
    );

    const favoriteList = (favorites || [])
      .map((favorite) => ({
        ...favorite,
        film: favoriteFilmMap.get(favorite.film_id) || null,
      }))
      .filter((favorite) => favorite.film !== null);

    return NextResponse.json({
      profile,
      current_user_id: currentMember.user_id,
      reviews,
      contributions: contributions || [],
      contribution_count: (contributions || []).length,
      favorites: favoriteList,
      favorite_count: favoriteList.length,
    });
  } catch (error) {
    console.error("Get member profile error:", error);

    return NextResponse.json(
      { error: "获取个人主页失败。" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: RouteContext
) {
  try {
    const currentMember = await getMember(req);

    if (!currentMember) {
      return NextResponse.json(
        { error: "请先登录俱乐部。" },
        { status: 401 }
      );
    }

    const { id } = await params;

    // 只能修改自己的个人资料
    if (currentMember.user_id !== id) {
      return NextResponse.json(
        { error: "你没有权限修改该成员的资料。" },
        { status: 403 }
      );
    }

    const body = await req.json();
    const nickname = String(body.nickname ?? "").trim();
    const bio = String(body.bio ?? "").trim();
    const avatar_url =
      body.avatar_url === null ? null : String(body.avatar_url ?? "").trim();

    if (!nickname || nickname.length > 32) {
      return NextResponse.json(
        { error: "昵称不能为空，且不能超过 32 个字符。" },
        { status: 400 }
      );
    }

    if (bio.length > 500) {
      return NextResponse.json(
        { error: "个人简介不能超过 500 个字符。" },
        { status: 400 }
      );
    }

    if (
      avatar_url &&
      (!avatar_url.startsWith("https://") ||
        !avatar_url.includes("/storage/v1/object/public/avatars/"))
    ) {
      return NextResponse.json(
        { error: "头像地址无效。" },
        { status: 400 }
      );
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
      return NextResponse.json(
        { error: "成员不存在或已停用。" },
        { status: 404 }
      );
    }

    return NextResponse.json({ profile });
  } catch (error) {
    console.error("Update member profile error:", error);

    return NextResponse.json(
      { error: "更新个人资料失败。" },
      { status: 500 }
    );
  }
}