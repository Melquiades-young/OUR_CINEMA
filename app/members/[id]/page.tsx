"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Film, Heart, BookOpen } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { apiFetch, usePrimeAuthToken } from "@/lib/auth-client";

const imageBase =
  process.env.NEXT_PUBLIC_TMDB_IMAGE_BASE ||
  "https://image.tmdb.org/t/p/w500";

type FilmItem = {
  id: string;
  title: string;
  original_title?: string | null;
  year?: number | null;
  poster_path?: string | null;
  director?: string | null;
};

type Review = {
  id: string;
  film_id: string;
  score: number;
  review: string;
  created_at: string;
  updated_at: string;
  film: FilmItem;

  like_count: number;
  liked_by_me: boolean;
  likers: {
    user_id: string;
    nickname: string;
    avatar_url: string | null;
    created_at: string;
  }[];
};

type Favorite = {
  id: string;
  film_id: string;
  created_at: string;
  film: FilmItem;
};

type ProfileData = {
  profile: {
    user_id: string;
    nickname: string;
    role: string;
    created_at: string;
    avatar_url: string | null;
    bio: string | null;
  };
  current_user: {
    user_id: string;
    nickname: string;
    avatar_url: string | null;
  };
  reviews: Review[];
  contributions: FilmItem[];
  contribution_count: number;
  favorites: Favorite[];
  favorite_count: number;
};

function posterUrl(path: string) {
  return path.startsWith("http") ? path : imageBase + path;
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
  });
}

/**
 * 个人主页缓存：memberId -> 数据。
 *
 * 之前每次点赞都会重新请求整页数据（profile + 影评 + 全部点赞 + 贡献 + 收藏，
 * 服务端还要重新验一次 token），所以点完爱心要等一两秒才变。
 * 现在点赞改成「本地乐观更新 + 只回写这一条」，只有切换成员或强制刷新才走网络。
 */
const PROFILE_TTL_MS = 60_000;

const profileCache = new Map<
  string,
  { data: ProfileData; at: number; currentUserId: string }
>();

// 正在进行的个人主页请求
const profileRequests = new Map<string, Promise<ProfileFetchResult>>();

type ProfileFetchResult = {
  status: number;
  ok: boolean;
  body: {
    current_user_id?: string;
    error?: string;
    [key: string]: unknown;
  };
};

const PROFILE_STORAGE_KEY = "oc-profile-cache-v2";

type StoredProfile = {
  data: ProfileData;
  at: number;
  currentUserId: string;
};

/** 把最近看过的个人主页存到 sessionStorage：刷新后立刻有内容，不闪白屏 */
function readStoredProfiles(): Record<string, StoredProfile> {
  if (typeof window === "undefined") return {};

  try {
    const raw = window.sessionStorage.getItem(PROFILE_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, StoredProfile>) : {};
  } catch {
    return {};
  }
}

function writeStoredProfiles(memberId: string, entry: StoredProfile) {
  if (typeof window === "undefined") return;

  try {
    const all = readStoredProfiles();

    all[memberId] = entry;

    // 只保留最近 10 个，避免无限增长
    const keys = Object.keys(all);

    if (keys.length > 10) {
      keys
        .sort((a, b) => all[b].at - all[a].at)
        .slice(10)
        .forEach((k) => delete all[k]);
    }

    window.sessionStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // 存储不可用时忽略
  }
}

function cachedProfile(memberId: string): ProfileData | null {
  const hit = profileCache.get(memberId);

  if (hit) {
    if (Date.now() - hit.at > PROFILE_TTL_MS) return null;
    return hit.data;
  }

  // 内存没有，但本次会话里看过：从 sessionStorage 取
  const stored = readStoredProfiles()[memberId];

  if (!stored) return null;
  if (Date.now() - stored.at > PROFILE_TTL_MS) return null;

  profileCache.set(memberId, {
    data: stored.data,
    at: stored.at,
    currentUserId: stored.currentUserId,
  });

  return stored.data;
}

function setProfileCache(memberId: string, data: ProfileData, currentUserId: string) {
  const entry = {
    data,
    at: Date.now(),
    currentUserId,
  };

  profileCache.set(memberId, entry);

  writeStoredProfiles(memberId, entry);

  return data;
}

/** 让某个成员的主页缓存失效 */
function dropProfileCache(memberId: string) {
  profileCache.delete(memberId);
}

function fetchProfileOnce(memberId: string, force = false) {
  if (!force) {
    const cached = profileCache.get(memberId);

    if (cached && Date.now() - cached.at < PROFILE_TTL_MS) {
      return Promise.resolve<ProfileFetchResult>({
        status: 200,
        ok: true,
        body: cached.data as unknown as ProfileFetchResult["body"],
      });
    }
  }

  const existing = profileRequests.get(memberId);

  if (existing) {
    return existing;
  }

  const request = (async (): Promise<ProfileFetchResult> => {
    const response = await apiFetch(
      `/api/members/${encodeURIComponent(memberId)}`
    );

    const body = await response.json();

    return {
      status: response.status,
      ok: response.ok,
      body,
    };
  })();

  profileRequests.set(memberId, request);

  void request
    .catch(() => undefined)
    .finally(() => {
      if (profileRequests.get(memberId) === request) {
        profileRequests.delete(memberId);
      }
    });

  return request;
}

export default function MemberPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const memberId = params.id;

  // 进入页面就预热登录态，点赞时无需再等 getSession()
  usePrimeAuthToken();

  /**
   * 命中缓存时直接用缓存渲染，不再先闪一个 LOADING 页。
   *
   * 注意：服务端渲染时 sessionStorage 不可用，所以服务端一定渲染 LOADING，
   * 客户端首帧也必须是 LOADING，等挂载后再读缓存，避免水合不匹配。
   */
  const [data, setData] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expandedReviews, setExpandedReviews] = useState<string[]>([]);

  // 当前正在查看点赞成员名单的影评
const [selectedLikers, setSelectedLikers] = useState<Review | null>(null);

// 每篇影评独立维护点赞请求队列
const likeQueueRef = useRef<
  Record<
    string,
    {
      desiredLiked: boolean;
      serverLiked: boolean;
      running: boolean;
    }
  >
>({});

// 当前正在处理点赞操作的影评 ID
// 点赞失败时的行内提示（不用 alert 打断操作）
const [likeError, setLikeError] = useState("");

  const [showAllContributions, setShowAllContributions] = useState(false);
const [showAllFavorites, setShowAllFavorites] = useState(false);
const [isOwnProfile, setIsOwnProfile] = useState(false);
const [editOpen, setEditOpen] = useState(false);
const [editNickname, setEditNickname] = useState("");
const [editBio, setEditBio] = useState("");
const [avatarFile, setAvatarFile] = useState<File | null>(null);
const [avatarPreview, setAvatarPreview] = useState("");
const [savingProfile, setSavingProfile] = useState(false);
const [editError, setEditError] = useState("");

  // 当前成员自己的 user_id：用于点赞的乐观更新（判断是不是给自己点赞）
  const currentUserIdRef = useRef("");
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadProfile() {
      // 只有在浏览器里才读本地缓存（服务端渲染时没有 sessionStorage）
      const cached =
        typeof window !== "undefined" ? cachedProfile(memberId) : null;

      // 有缓存：先用缓存渲染，再在后台静默刷新
      if (cached) {
  const cachedCurrentUserId =
    profileCache.get(memberId)?.currentUserId || "";

  currentUserIdRef.current = cachedCurrentUserId;

  setData(cached);
  setIsOwnProfile(cachedCurrentUserId === memberId);
  setLoading(false);
} else {
        setLoading(true);
      }

      setError("");

      try {
        const result = await fetchProfileOnce(memberId, Boolean(cached));

        if (cancelled) return;

        if (result.status === 0) {
          router.replace("/");
          return;
        }

        if (result.status === 401 || result.status === 403) {
          await supabaseBrowser().auth.signOut();
          router.replace("/");
          return;
        }

        if (!result.ok) {
          throw new Error(result.body.error || "无法加载个人主页。");
        }

        const payload = result.body as ProfileData;
        const currentUserId = String(result.body.current_user_id || "");

        currentUserIdRef.current = currentUserId;
        setProfileCache(memberId, payload, currentUserId);

        setIsOwnProfile(currentUserId === memberId);
        setData(payload);
      } catch (err) {
        if (!cancelled && !cached) {
          setError(
            err instanceof Error ? err.message : "加载个人主页失败。"
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadProfile();

    return () => {
      cancelled = true;
    };
  }, [memberId, router]);

  function openEditProfile() {
  if (!data) return;

  setEditNickname(data.profile.nickname);
  setEditBio(data.profile.bio || "");
  setAvatarFile(null);
  setAvatarPreview(data.profile.avatar_url || "");
  setEditError("");
  setEditOpen(true);
}

function handleAvatarChange(file: File | null) {
  setEditError("");

  if (!file) return;

  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    setEditError("请选择 JPG、PNG 或 WebP 图片。");
    return;
  }

  if (file.size > 2 * 1024 * 1024) {
    setEditError("头像图片不能超过 2 MB。");
    return;
  }

  setAvatarFile(file);
  setAvatarPreview(URL.createObjectURL(file));
}

async function saveProfile() {
  if (!data) return;

  const nickname = editNickname.trim();
  const bio = editBio.trim();

  if (!nickname || nickname.length > 32) {
    setEditError("昵称不能为空，且不能超过 32 个字符。");
    return;
  }

  if (bio.length > 500) {
    setEditError("个人简介不能超过 500 个字符。");
    return;
  }

  setSavingProfile(true);
  setEditError("");

  try {
    const supabase = supabaseBrowser();

    const { data: sessionData, error: sessionError } =
      await supabase.auth.getSession();

    if (sessionError) throw sessionError;

    const session = sessionData.session;

    if (!session?.access_token || !session.user) {
      throw new Error("登录状态已失效，请重新登录。");
    }

    let avatarUrl = data.profile.avatar_url;

    // 如果选择了新图片，先上传到 Storage
    if (avatarFile) {
      const extension =
        avatarFile.type === "image/png"
          ? "png"
          : avatarFile.type === "image/webp"
            ? "webp"
            : "jpg";

      const filePath =
        `${session.user.id}/${crypto.randomUUID()}.${extension}`;

      const { error: uploadError } = await supabase.storage
        .from("avatars")
        .upload(filePath, avatarFile, {
          contentType: avatarFile.type,
          upsert: false,
        });

      if (uploadError) throw uploadError;

      const { data: publicData } = supabase.storage
        .from("avatars")
        .getPublicUrl(filePath);

      avatarUrl = publicData.publicUrl;
    }

    const response = await apiFetch(`/api/members/${memberId}`, {
      method: "PATCH",
      body: JSON.stringify({
        nickname,
        bio,
        avatar_url: avatarUrl,
      }),
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || "保存失败。");
    }

    setData((current) => {
      if (!current) return current;

      const next = { ...current, profile: result.profile };

      setProfileCache(memberId, next, currentUserIdRef.current);

      return next;
    });

    setEditOpen(false);
    setAvatarFile(null);
  } catch (err) {
    setEditError(
      err instanceof Error ? err.message : "保存个人资料失败。"
    );
  } finally {
    setSavingProfile(false);
  }
}

  function toggleReview(id: string) {
    setExpandedReviews((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id]
    );
  }

  /**
   * 点赞或取消点赞。
   *
   * 关键修复：以前点完要等 `/api/ratings/:id/likes` 再等一次整页 profile 刷新，
   * 才会更新界面，所以爱心一直「慢半拍」，而且爱心和后面的头像组来自两次
   * 不同的更新，会出现不一致。
   *
   * 现在的做法：
   * 1. 点击当下同步更新「爱心 + 点赞数 + 头像组」，两者在同一次 setState 里完成；
   * 2. 请求失败才回滚；
   * 3. 不再重新拉整页数据。
   */
  
async function toggleReviewLike(item: Review) {
  const me = currentUserIdRef.current;
const currentUser = data?.current_user;

if (!me || !currentUser) return;

const currentUserNickname = currentUser.nickname;
const currentUserAvatarUrl = currentUser.avatar_url;

  // 获取这篇影评自己的队列；首次点击时初始化服务器状态
  const queue = likeQueueRef.current[item.id] ?? {
    desiredLiked: item.liked_by_me,
    serverLiked: item.liked_by_me,
    running: false,
  };

  // 基于队列中的最新意图切换，而不是基于可能过期的 item
  const nextLiked = !queue.desiredLiked;
  queue.desiredLiked = nextLiked;
  likeQueueRef.current[item.id] = queue;

  // 统一更新影评的点赞状态、数量和头像
  function updateReviewLike(review: Review, liked: boolean): Review {
    const countDifference =
      Number(liked) - Number(review.liked_by_me);

    let likers = review.likers;

    if (liked) {
      const selfLiker = {
        user_id: me,
        nickname: currentUserNickname,
        avatar_url: currentUserAvatarUrl,
        created_at: new Date().toISOString(),
      };

      likers = [
        selfLiker,
        ...review.likers.filter((liker) => liker.user_id !== me),
      ];
    } else {
      likers = review.likers.filter(
        (liker) => liker.user_id !== me
      );
    }

    return {
      ...review,
      liked_by_me: liked,
      like_count: Math.max(
        0,
        review.like_count + countDifference
      ),
      likers,
    };
  }

  // 立即更新页面上的影评
  setData((current) => {
    if (!current) return current;

    const next = {
      ...current,
      reviews: current.reviews.map((review) =>
        review.id === item.id
          ? updateReviewLike(review, nextLiked)
          : review
      ),
    };

    setProfileCache(memberId, next, me);

    return next;
  });

  // 如果点赞成员弹窗正显示这篇影评，也同步更新
  setSelectedLikers((current) => {
    if (!current || current.id !== item.id) return current;

    return updateReviewLike(current, nextLiked);
  });

  // 已有请求正在执行：只更新最新意图，不并发发送请求
  if (queue.running) return;

  queue.running = true;

  try {
    // 只发送必要的请求，直到服务器状态追上用户最后一次点击
    while (queue.serverLiked !== queue.desiredLiked) {
      const targetLiked = queue.desiredLiked;

      const response = await apiFetch(
        `/api/ratings/${encodeURIComponent(item.id)}/likes`,
        {
          method: targetLiked ? "POST" : "DELETE",
        }
      );

      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || "点赞操作失败。");
      }

      // 当前请求成功，记录已经确认的服务器状态
      queue.serverLiked = targetLiked;
    }
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "点赞操作失败。";

    // 请求失败：放弃尚未完成的点击意图，恢复到服务器已确认的状态
    queue.desiredLiked = queue.serverLiked;

    if (mountedRef.current) {
      setData((current) => {
        if (!current) return current;

        const next = {
          ...current,
          reviews: current.reviews.map((review) =>
            review.id === item.id
              ? updateReviewLike(review, queue.serverLiked)
              : review
          ),
        };

        setProfileCache(memberId, next, me);

        return next;
      });

      setSelectedLikers((current) => {
        if (!current || current.id !== item.id) return current;

        return updateReviewLike(current, queue.serverLiked);
      });

      setLikeError(message);
    }
  } finally {
    queue.running = false;

    // 只有状态已经同步，才清除这篇影评的队列
    if (queue.serverLiked === queue.desiredLiked) {
      delete likeQueueRef.current[item.id];
    }
  }
}

  if (loading) {
    return (
      <main className="shell">
        <div className="eyebrow" style={{ paddingTop: 80 }}>
          LOADING MEMBER PROFILE
        </div>
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="shell">
        <Link href="/" className="muted">
          <ArrowLeft size={15} style={{ verticalAlign: "middle" }} />
          返回电影资料馆
        </Link>
        <div className="empty" style={{ marginTop: 60 }}>
          {error || "成员资料不存在。"}
        </div>
      </main>
    );
  }

  const { profile, reviews, contributions, favorites } = data;

  return (
    <main className="shell member-page">
      <header className="topbar">
        <Link
          href="/"
          style={{ color: "inherit", textDecoration: "none" }}
        >
          <div className="brand">OUR CINEMA</div>
          <div className="eyebrow">A PRIVATE FILM CLUB</div>
        </Link>

        <Link href="/" className="btn">
          <ArrowLeft size={15} />
          返回资料馆
        </Link>
      </header>

      <section className="member-profile">
        <div className="member-avatar">
          {profile.avatar_url ? (
            <img src={profile.avatar_url} alt={profile.nickname} />
          ) : (
            <span>{profile.nickname.slice(0, 1).toUpperCase()}</span>
          )}
        </div>

        <div className="member-intro">
          <div className="eyebrow">A MEMBER OF OUR CINEMA</div>
          <h1>{profile.nickname}</h1>

          <p className="member-bio">
            {profile.bio || "还没有写下个人简介。"}
          </p>

          {isOwnProfile && (
  <button
    type="button"
    className="btn member-edit-button"
    onClick={openEditProfile}
  >
    编辑个人资料
  </button>
)}

          <div className="member-joined">
            JOINED {formatDate(profile.created_at).toUpperCase()}
          </div>
        </div>
      </section>

      {likeError && (
        <div
          className="notice"
          role="status"
          style={{ marginTop: 18, cursor: "pointer" }}
          onClick={() => setLikeError("")}
        >
          {likeError}（点击关闭）
        </div>
      )}

      <section className="member-section">
        <div className="member-section-heading">
          <div>
            <div className="eyebrow">WORDS ABOUT FILMS</div>
            <h2>
              <BookOpen size={20} />
              Writings
            </h2>
          </div>
          <span className="member-count">
            {reviews.length.toString().padStart(2, "0")} REVIEWS
          </span>
        </div>

        {reviews.length === 0 ? (
          <div className="member-empty">还没有发表过影评。</div>
        ) : (
          <div className="review-list">
            {reviews.map((item) => {
              const expanded = expandedReviews.includes(item.id);
              const long = item.review.length > 300;

              return (
                <article className="review-entry" key={item.id}>
                  <Link
                    href={`/films/${item.film.id}`}
                    className="review-poster"
                  >
                    {item.film.poster_path ? (
                      <img
                        src={posterUrl(item.film.poster_path)}
                        alt={item.film.title}
                      />
                    ) : (
                      <div className="poster-placeholder">OC</div>
                    )}
                  </Link>

                  <div className="review-content">
                    <div className="eyebrow">FILM REVIEW</div>

                    <Link
                      href={`/films/${item.film.id}`}
                      className="review-film-title"
                    >
                      {item.film.title}
                    </Link>

                    <div className="review-film-meta">
                      {item.film.year || "年份未知"}
                      {item.film.director
                        ? ` · ${item.film.director}`
                        : ""}
                    </div>

                    <div className="review-score">
                      {Number(item.score).toFixed(1)}
                      <span> / 10</span>
                    </div>

                    <div className="review-quote">
  <span className="review-quote-open">「</span>

  <span className="review-quote-text">
    {long && !expanded
      ? item.review.slice(0, 300) + "…"
      : item.review}
  </span>

  <span className="review-quote-close">」</span>
</div>

                    {long && (
                      <button
                        className="review-expand"
                        onClick={() => toggleReview(item.id)}
                      >
                        {expanded ? "收起" : "阅读全文"}
                      </button>
                    )}

                    <div className="review-footer">
                      
  <div className="review-like-area">
  {/* 心形按钮 */}
  <button
    type="button"
    className={`review-like-button ${item.liked_by_me ? "liked" : ""}`}
    onClick={() => toggleReviewLike(item)}
    aria-label={item.liked_by_me ? "取消点赞" : "点赞"}
    title={item.liked_by_me ? "取消点赞" : "点赞"}
  >
    <Heart
      size={15}
      fill={item.liked_by_me ? "currentColor" : "none"}
      strokeWidth={1.7}
    />
  </button>

  {/* 头像组 */}
  <button
    type="button"
    className="review-likers"
    onClick={() => setSelectedLikers(item)}
    aria-label={`查看 ${item.like_count} 位点赞成员`}
    title="查看点赞成员"
  >
    {item.likers.slice(0, 5).map((liker, index) => (
      <span
        className="review-liker-avatar"
        key={liker.user_id}
        style={{ zIndex: 5 - index }}
      >
        {liker.avatar_url ? (
          <img src={liker.avatar_url} alt={liker.nickname} />
        ) : (
          <span>{liker.nickname.slice(0, 1).toUpperCase()}</span>
        )}
      </span>
    ))}

    {item.like_count > 5 && (
      <span className="review-liker-more">
        +{item.like_count - 5}
      </span>
    )}
  </button>
</div>

  <div className="review-date">
    {formatDate(item.updated_at)}
  </div>
</div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="member-section">
        <div className="member-section-heading">
          <div>
            <div className="eyebrow">ADDED TO THE ARCHIVE</div>
            <h2>
              <Film size={20} />
              Contributions
            </h2>
          </div>
          <span className="member-count">
            {data.contribution_count.toString().padStart(2, "0")} FILMS
          </span>
        </div>

        {contributions.length === 0 ? (
  <div className="member-empty">还没有添加过电影。</div>
) : !showAllContributions ? (
  <button
    type="button"
    className="collection-preview"
    onClick={() => setShowAllContributions(true)}
    aria-expanded={false}
  >
    <span className="collection-stack" aria-hidden="true">
      {contributions.slice(0, 5).map((film, index) => (
        <span
          className="collection-stack-card"
          key={film.id}
          style={{
            left: `${index * 34}px`,
            zIndex: index + 1,
          }}
        >
          {film.poster_path ? (
            <img src={posterUrl(film.poster_path)} alt="" />
          ) : (
            <span className="poster-placeholder">OC</span>
          )}
        </span>
      ))}
    </span>

    <span className="collection-preview-copy">
      <span className="collection-preview-label">
        VIEW COLLECTION
      </span>
      <span className="collection-preview-count">
        {data.contribution_count} FILMS
      </span>
      <span className="collection-preview-hint">
        点击展开全部电影 ↗
      </span>
    </span>
  </button>
) : (
  <>
    <div className="member-film-grid">
      {contributions.map((film) => (
        <Link
          href={`/films/${film.id}`}
          className="member-film-card"
          key={film.id}
        >
          <div className="member-film-poster">
            {film.poster_path ? (
              <img src={posterUrl(film.poster_path)} alt={film.title} />
            ) : (
              <div className="poster-placeholder">OC</div>
            )}
          </div>
          <div className="member-film-title">{film.title}</div>
          <div className="member-film-meta">
            {film.year || "年份未知"}
          </div>
        </Link>
      ))}
    </div>

    <button
      type="button"
      className="collection-collapse"
      onClick={() => setShowAllContributions(false)}
    >
      收起 ↑
    </button>
  </>
)}
      </section>

      <section className="member-section">
        <div className="member-section-heading">
          <div>
            <div className="eyebrow">PERSONAL SELECTION</div>
            <h2>
              <Heart size={20} />
              Favorites
            </h2>
          </div>
          <span className="member-count">
            {data.favorite_count.toString().padStart(2, "0")} FILMS
          </span>
        </div>

 {favorites.length === 0 ? (
  <div className="member-empty">还没有收藏电影。</div>
) : !showAllFavorites ? (
  <button
    type="button"
    className="collection-preview"
    onClick={() => setShowAllFavorites(true)}
    aria-expanded={false}
  >
    <span className="collection-stack" aria-hidden="true">
      {favorites.slice(0, 5).map((favorite, index) => (
        <span
          className="collection-stack-card"
          key={favorite.id}
          style={{
            left: `${index * 34}px`,
            zIndex: index + 1,
          }}
        >
          {favorite.film.poster_path ? (
            <img src={posterUrl(favorite.film.poster_path)} alt="" />
          ) : (
            <span className="poster-placeholder">OC</span>
          )}
        </span>
      ))}
    </span>

    <span className="collection-preview-copy">
      <span className="collection-preview-label">
        PERSONAL SELECTION
      </span>
      <span className="collection-preview-count">
        {data.favorite_count} FILMS
      </span>
      <span className="collection-preview-hint">
        点击展开全部电影 ↗
      </span>
    </span>
  </button>
) : (
  <>
    <div className="member-film-grid">
      {favorites.map((favorite) => (
        <Link
          href={`/films/${favorite.film.id}`}
          className="member-film-card"
          key={favorite.id}
        >
          <div className="member-film-poster">
            {favorite.film.poster_path ? (
              <img
                src={posterUrl(favorite.film.poster_path)}
                alt={favorite.film.title}
              />
            ) : (
              <div className="poster-placeholder">OC</div>
            )}
          </div>
          <div className="member-film-title">
            {favorite.film.title}
          </div>
          <div className="member-film-meta">
            {favorite.film.year || "年份未知"}
          </div>
        </Link>
      ))}
    </div>

    <button
      type="button"
      className="collection-collapse"
      onClick={() => setShowAllFavorites(false)}
    >
      收起 ↑
    </button>
  </>
)}
      </section>

      <footer className="footer">
        <span>OUR CINEMA · PRIVATE FILM CLUB</span>
        <span>MADE FOR FRIENDS, KEPT FOR MEMORIES</span>
        {editOpen && (
  <div className="modal-backdrop">
    <div className="modal member-edit-modal">
      <h2>编辑个人资料</h2>

      <div className="stack">
        <label className="member-edit-avatar">
          {avatarPreview ? (
            <img src={avatarPreview} alt="头像预览" />
          ) : (
            <span>选择头像</span>
          )}

          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            hidden
            onChange={(e) =>
              handleAvatarChange(e.target.files?.[0] || null)
            }
          />
        </label>

        <div className="muted" style={{ fontSize: 12 }}>
          支持 JPG、PNG、WebP，最大 2 MB。点击图片即可更换。
        </div>

        <label className="stack">
          <span>昵称</span>
          <input
            className="field"
            value={editNickname}
            maxLength={32}
            onChange={(e) => setEditNickname(e.target.value)}
            placeholder="输入昵称"
          />
        </label>

        <label className="stack">
          <span>个人简介</span>
          <textarea
            className="field"
            rows={4}
            maxLength={500}
            value={editBio}
            onChange={(e) => setEditBio(e.target.value)}
            placeholder="写一点关于自己的介绍……"
          />
          <span className="muted" style={{ fontSize: 11 }}>
            {editBio.length}/500
          </span>
        </label>

        {editError && (
          <div className="notice">{editError}</div>
        )}

        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button
            className="btn"
            type="button"
            disabled={savingProfile}
            onClick={() => setEditOpen(false)}
          >
            取消
          </button>

          <button
            className="btn primary"
            type="button"
            disabled={savingProfile}
            onClick={saveProfile}
          >
            {savingProfile ? "保存中…" : "保存资料"}
          </button>
        </div>
      </div>
    </div>
  </div>
)}
      </footer>
    </main>
  );
}