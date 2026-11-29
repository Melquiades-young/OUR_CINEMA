"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Film, Heart, BookOpen } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase-browser";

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

type ProfileFetchResult = {
  status: number;
  ok: boolean;
  body: {
    current_user_id?: string;
    error?: string;
    [key: string]: unknown;
  };
};

// 正在进行的个人主页请求
const profileRequests = new Map<
  string,
  Promise<ProfileFetchResult>
>();

function fetchProfileOnce(memberId: string) {
  const existing = profileRequests.get(memberId);

  if (existing) {
    return existing;
  }

  const request = (async (): Promise<ProfileFetchResult> => {
    const supabase = supabaseBrowser();

    const { data, error } = await supabase.auth.getSession();

    if (error) throw error;

    const token = data.session?.access_token;

    if (!token) {
      return { status: 0, ok: false, body: {} };
    }

    const response = await fetch(
      `/api/members/${encodeURIComponent(memberId)}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );

    const body = await response.json();

    return {
      status: response.status,
      ok: response.ok,
      body,
    };
  })();

  profileRequests.set(memberId, request);

  // 成功或失败后都清除请求记录
  void request.then(
    () => {
      if (profileRequests.get(memberId) === request) {
        profileRequests.delete(memberId);
      }
    },
    () => {
      if (profileRequests.get(memberId) === request) {
        profileRequests.delete(memberId);
      }
    }
  );

  return request;
}

export default function MemberPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const memberId = params.id;

  const [data, setData] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expandedReviews, setExpandedReviews] = useState<string[]>([]);

  // 当前正在查看点赞成员名单的影评
const [selectedLikers, setSelectedLikers] = useState<Review | null>(null);

// 当前正在处理点赞操作的影评 ID
const [likingReviewId, setLikingReviewId] = useState<string | null>(null);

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

  useEffect(() => {
  let cancelled = false;

  async function loadProfile() {
    setLoading(true);
    setError("");

    try {
      const result = await fetchProfileOnce(memberId);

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
        throw new Error(
          result.body.error || "无法加载个人主页。"
        );
      }

      setIsOwnProfile(
        result.body.current_user_id === memberId
      );

      setData(result.body as ProfileData);
    } catch (err) {
      if (!cancelled) {
        setError(
          err instanceof Error
            ? err.message
            : "加载个人主页失败。"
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

    const response = await fetch(`/api/members/${memberId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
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

    setData((current) =>
      current
        ? { ...current, profile: result.profile }
        : current
    );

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

  // 点赞或取消点赞
async function toggleReviewLike(item: Review) {
  if (likingReviewId) return;

  setLikingReviewId(item.id);

  try {
    const supabase = supabaseBrowser();
    const { data: sessionData, error: sessionError } =
      await supabase.auth.getSession();

    if (sessionError) throw sessionError;

    const token = sessionData.session?.access_token;

    if (!token) {
      throw new Error("登录状态已失效，请重新登录。");
    }

    const response = await fetch(
      `/api/ratings/${item.id}/likes`,
      {
        method: item.liked_by_me ? "DELETE" : "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || "点赞操作失败。");
    }

    // 重新获取个人主页数据，确保头像、数量和点赞状态同步
    const refreshed = await fetchProfileOnce(memberId);

    if (!refreshed.ok) {
      throw new Error(
        refreshed.body.error || "点赞成功，但刷新数据失败。"
      );
    }

    setData(refreshed.body as ProfileData);
  } catch (err) {
    window.alert(
      err instanceof Error ? err.message : "点赞操作失败。"
    );
  } finally {
    setLikingReviewId(null);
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
    disabled={likingReviewId === item.id}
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