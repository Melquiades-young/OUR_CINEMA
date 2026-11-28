"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Star,
  Film as FilmIcon,
  Send,
  Bookmark,
} from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import {
  detailCache,
  filmsStore,
  type DetailFilm,
  type DetailPayload,
  type Rating,
} from "@/lib/films-cache";

const imageBase =
  process.env.NEXT_PUBLIC_TMDB_IMAGE_BASE ||
  "https://image.tmdb.org/t/p/w500";

export default function FilmDetailPage() {
  const params = useParams();
  const filmId = params.id as string;

  // 先用快取渲染：優先用詳情快取，其次用列表頁已有的電影資料
  const [film, setFilm] = useState<DetailFilm | null>(() => {
    const cached = detailCache.get(filmId);
    if (cached) return cached.film;

    const fromList = filmsStore.list.find((f) => f.id === filmId);
    return (fromList as unknown as DetailFilm) ?? null;
  });

  const [ratings, setRatings] = useState<Rating[]>(
    () => detailCache.get(filmId)?.ratings ?? []
  );
  const [average, setAverage] = useState(
    () => Number(detailCache.get(filmId)?.average) || 0
  );
  const [ratingCount, setRatingCount] = useState(
    () => detailCache.get(filmId)?.count ?? 0
  );

  const [score, setScore] = useState(() => {
    const mine = detailCache.get(filmId)?.ratings.find((r) => r.is_mine);
    return mine ? String(mine.score) : "";
  });
  const [review, setReview] = useState(() => {
    const mine = detailCache.get(filmId)?.ratings.find((r) => r.is_mine);
    return mine?.review || "";
  });

  // 只有「完全沒有任何資料」時才顯示整頁載入
  const [filmLoading, setFilmLoading] = useState(film === null);
  // 評分區塊是否仍在首次載入
  const [ratingsLoading, setRatingsLoading] = useState(
    !detailCache.has(filmId)
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const [isFavorite, setIsFavorite] = useState(false);
const [favoriteLoading, setFavoriteLoading] = useState(true);
const [favoriteSaving, setFavoriteSaving] = useState(false);

  // 用戶開始輸入後，背景刷新不再覆蓋他正在編輯的內容
  const formTouched = useRef(false);

  const supabase = useMemo(() => supabaseBrowser(), []);

  const authHeaders = useCallback(async () => {
    const { data } = await supabase.auth.getSession();

    if (!data.session?.access_token) {
      throw new Error("登录状态已失效，请重新进入俱乐部。");
    }

    return {
      Authorization: `Bearer ${data.session.access_token}`,
    };
  }, [supabase]);

  const applyDetail = useCallback((payload: DetailPayload) => {
    setFilm(payload.film);
    setRatings(payload.ratings || []);
    setAverage(Number(payload.average) || 0);
    setRatingCount(Number(payload.count) || 0);

    if (!formTouched.current) {
      const mine = (payload.ratings || []).find((item) => item.is_mine);

      if (mine) {
        setScore(String(mine.score));
        setReview(mine.review || "");
      }
    }
  }, []);

  // 一次請求拿到電影 + 評分；背景刷新，不閃整頁
  const loadData = useCallback(async () => {
    try {
      const headers = await authHeaders();

      const response = await fetch(
        `/api/films/${encodeURIComponent(filmId)}/detail`,
        { headers }
      );

      const data = await response.json();

      if (response.status === 404) {
        detailCache.delete(filmId);
        setFilm(null);
        throw new Error(data.error || "没有找到这部电影。");
      }

      if (!response.ok) {
        throw new Error(data.error || "加载失败。");
      }

      detailCache.set(filmId, data as DetailPayload);
      applyDetail(data as DetailPayload);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "加载失败，请稍后重试。"
      );
    } finally {
      setFilmLoading(false);
      setRatingsLoading(false);
    }
  }, [authHeaders, filmId, applyDetail]);

  const loadFavorite = useCallback(async () => {
  try {
    const headers = await authHeaders();

    const response = await fetch(
      `/api/favorites?film_id=${encodeURIComponent(filmId)}`,
      { headers }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "读取收藏状态失败。");
    }

    setIsFavorite(data.is_favorite);
  } catch (error) {
    setMessage(
      error instanceof Error ? error.message : "读取收藏状态失败。"
    );
  } finally {
    setFavoriteLoading(false);
  }
}, [authHeaders, filmId]);

useEffect(() => {
  loadFavorite();
}, [loadFavorite]);

async function toggleFavorite() {
  if (favoriteSaving || favoriteLoading) return;

  setFavoriteSaving(true);
  setMessage("");

  try {
    const headers = await authHeaders();

    const response = await fetch("/api/favorites", {
      method: isFavorite ? "DELETE" : "POST",
      headers: {
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify({
        film_id: filmId,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "操作收藏失败。");
    }

    setIsFavorite(!isFavorite);
  } catch (error) {
    setMessage(
      error instanceof Error ? error.message : "操作失败，请稍后重试。"
    );
  } finally {
    setFavoriteSaving(false);
  }
}

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function saveRating(e: React.FormEvent) {
    e.preventDefault();
    setMessage("");

    const numericScore = Number(score);

    if (
      score.trim() === "" ||
      !Number.isFinite(numericScore) ||
      numericScore < 0 ||
      numericScore > 10 ||
      !/^\d+(\.\d)?$/.test(score.trim())
    ) {
      setMessage("请输入 0–10 之间的评分，最多保留一位小数。");
      return;
    }

    if (review.length > 5000) {
      setMessage("影评不能超过 5000 个字符。");
      return;
    }

    setSaving(true);

    try {
      const headers = await authHeaders();

      const response = await fetch("/api/ratings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...headers,
        },
        body: JSON.stringify({
          film_id: filmId,
          score: numericScore,
          review,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "保存失败。");
      }

      setMessage("评分与影评已保存。");

      // 保存後在背景刷新評分，不再整頁顯示 loading
      formTouched.current = false;
      await loadData();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "保存失败，请稍后重试。"
      );
    } finally {
      setSaving(false);
    }
  }

  if (filmLoading) {
    return (
      <main className="shell">
        <div className="eyebrow" style={{ padding: 40 }}>
          OUR CINEMA · LOADING FILM
        </div>
      </main>
    );
  }

  if (!film) {
    return (
      <main className="shell">
        <div style={{ padding: 40 }}>
          <p>{message || "没有找到这部电影。"}</p>
          <Link href="/" className="btn">
            <ArrowLeft size={15} /> 返回电影库
          </Link>
        </div>
      </main>
    );
  }

  const poster = film.poster_path
    ? film.poster_path.startsWith("http")
      ? film.poster_path
      : imageBase + film.poster_path
    : null;

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <Link
            href="/"
            className="btn"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              textDecoration: "none",
            }}
          >
            <ArrowLeft size={15} />
            返回电影库
          </Link>
        </div>

        <div className="brand">OUR CINEMA</div>
      </header>

      {/* 电影资料 */}
      <section
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(180px, 280px) 1fr",
          gap: 36,
          padding: "40px 0 55px",
          alignItems: "start",
        }}
      >
        <div
          style={{
            width: "100%",
            aspectRatio: "2 / 3",
            background: "var(--surface, #222)",
            borderRadius: 8,
            overflow: "hidden",
          }}
        >
          {poster ? (
            <img
              src={poster}
              alt={film.title}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
              }}
            />
          ) : (
            <div
              style={{
                height: "100%",
                display: "grid",
                placeItems: "center",
              }}
            >
              <FilmIcon size={48} />
            </div>
          )}
        </div>

        <div>
          <div className="eyebrow">THE FILM ARCHIVE</div>

          <h1
            style={{
              fontSize: "clamp(30px, 5vw, 52px)",
              lineHeight: 1.15,
              margin: "15px 0 8px",
            }}
          >
            {film.title}
          </h1>

          {film.original_title && film.original_title !== film.title && (
            <div className="muted" style={{ fontSize: 16 }}>
              {film.original_title}
            </div>
          )}

          <div className="film-meta" style={{ marginTop: 20, fontSize: 14 }}>
            {film.year || "年份未知"}
            {film.country ? ` · ${film.country}` : ""}
            {film.runtime ? ` · ${film.runtime} 分钟` : ""}
          </div>

          {film.director && (
            <p style={{ marginTop: 20 }}>
              <span className="muted">导演：</span>
              {film.director}
            </p>
          )}

          <div
  style={{
    marginTop: 12,
    fontFamily: "monospace",
    fontSize: 10,
    letterSpacing: "0.08em",
    color: "var(--muted)",
    opacity: 0.75,
  }}
>
  ADDED BY ·{" "}
  {film.added_by ? (
    <Link
      href={`/members/${film.added_by}`}
      className="member-name-link"
    >
      {film.added_by_nickname || "未知成员"}
    </Link>
  ) : (
    "未知成员"
  )}
</div>

 <button
  type="button"
  className="btn"
  onClick={toggleFavorite}
  disabled={favoriteLoading || favoriteSaving}
  style={{
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
    marginTop: 22,
    padding: "10px 16px",
    fontSize: 12,
    letterSpacing: "0.06em",
    minWidth: 205,
    minHeight: 40,
    opacity: favoriteLoading || favoriteSaving ? 0.7 : 1,
    transition: "opacity 0.2s ease",
  }}
>
  {favoriteLoading || favoriteSaving ? (
    <span className="favorite-spinner" />
  ) : (
    <Bookmark
      size={16}
      fill={isFavorite ? "currentColor" : "none"}
    />
  )}

  {favoriteLoading
    ? "CHECKING"
    : favoriteSaving
      ? "SAVING"
      : isFavorite
        ? "SAVED TO FAVORITES"
        : "ADD TO FAVORITES"}
</button>

          {film.overview && (
            <div
              style={{
                marginTop: 28,
                lineHeight: 1.9,
                maxWidth: 680,
                whiteSpace: "pre-wrap",
              }}
            >
              <div className="eyebrow" style={{ marginBottom: 12 }}>
                SYNOPSIS
              </div>
              {film.overview}
            </div>
          )}

          <div
            style={{
              display: "flex",
              gap: 35,
              marginTop: 35,
              paddingTop: 24,
              borderTop: "1px solid var(--border, #444)",
            }}
          >
            <div>
              <div className="eyebrow">CLUB RATING</div>
              <div
                style={{
                  fontFamily: "Georgia, serif",
                  fontSize: 36,
                  marginTop: 6,
                }}
              >
                {!ratingsLoading && ratingCount > 0
                  ? average.toFixed(1)
                  : "—"}
                <span className="muted" style={{ fontSize: 15 }}>
                  {" "}
                  / 10
                </span>
              </div>
            </div>

            <div>
              <div className="eyebrow">MEMBER RATINGS</div>
              <div
                style={{
                  fontFamily: "Georgia, serif",
                  fontSize: 36,
                  marginTop: 6,
                }}
              >
                {ratingsLoading ? "—" : ratingCount}
              </div>
            </div>
          </div>
        </div>
      </section>

      <div
        style={{
          borderTop: "1px solid var(--border, #444)",
          paddingTop: 40,
        }}
      >
        {/* 当前用户影评 */}
        <section style={{ maxWidth: 760, marginBottom: 65 }}>
          <div className="eyebrow">MY REVIEW</div>
          <h2 style={{ fontSize: 28, margin: "10px 0 25px" }}>
            我的评分与影评
          </h2>

          <form className="stack" onSubmit={saveRating}>
            <label style={{ display: "block" }}>
              <div className="eyebrow" style={{ marginBottom: 10 }}>
                YOUR SCORE · 0–10
              </div>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                }}
              >
                <Star size={23} />
                <input
                  className="field"
                  type="number"
                  min="0"
                  max="10"
                  step="0.1"
                  placeholder="例如：8.5"
                  value={score}
                  onChange={(e) => {
                    formTouched.current = true;
                    setScore(e.target.value);
                  }}
                  required
                  style={{ maxWidth: 160 }}
                />
                <span className="muted">/ 10</span>
              </div>
            </label>

            <label style={{ display: "block" }}>
              <div className="eyebrow" style={{ marginBottom: 10 }}>
                YOUR REVIEW
              </div>

              <textarea
                className="field"
                rows={7}
                maxLength={5000}
                placeholder="写下你对这部电影的感受……"
                value={review}
                onChange={(e) => {
                  formTouched.current = true;
                  setReview(e.target.value);
                }}
                style={{ width: "100%", resize: "vertical" }}
              />

              <div
                className="muted"
                style={{ textAlign: "right", fontSize: 12, marginTop: 5 }}
              >
                {review.length} / 5000
              </div>
            </label>

            {message && (
              <div className="notice" role="status">
                {message}
              </div>
            )}

            <div>
              <button className="btn primary" type="submit" disabled={saving}>
                <Send
                  size={15}
                  style={{ verticalAlign: "middle", marginRight: 7 }}
                />
                {saving ? "正在保存…" : "保存评分与影评"}
              </button>
            </div>
          </form>
        </section>

        {/* 成员影评 */}
        <section>
          <div className="eyebrow">MEMBERS' REVIEWS</div>
          <h2 style={{ fontSize: 28, margin: "10px 0 28px" }}>
            俱乐部成员的感受
          </h2>

          {ratingsLoading ? (
            <div className="empty">
              <Star size={26} />
              <p>正在加载成员影评…</p>
            </div>
          ) : ratings.length === 0 ? (
            <div className="empty">
              <Star size={26} />
              <p>还没有人评价这部电影。</p>
            </div>
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                gap: 18,
              }}
            >
              {ratings.map((item) => (
                <article
                  key={item.id}
                  style={{
                    padding: 22,
                    border: "1px solid var(--border, #444)",
                    borderRadius: 8,
                    background: "var(--card, transparent)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 12,
                      alignItems: "center",
                    }}
                  >
                    <strong>{item.nickname || "俱乐部成员"}</strong>

                    <span
                      style={{
                        fontFamily: "Georgia, serif",
                        fontSize: 23,
                      }}
                    >
                      <Star
                        size={15}
                        style={{
                          display: "inline",
                          marginRight: 5,
                        }}
                      />
                      {Number(item.score).toFixed(1)}
                    </span>
                  </div>

                  {item.review ? (
                    <p
                      style={{
                        lineHeight: 1.85,
                        whiteSpace: "pre-wrap",
                        marginTop: 18,
                        overflowWrap: "anywhere",
                      }}
                    >
                      {item.review}
                    </p>
                  ) : (
                    <p className="muted" style={{ marginTop: 18 }}>
                      这位成员只留下了评分。
                    </p>
                  )}

                  {item.created_at && (
                    <div
                      className="muted"
                      style={{
                        fontSize: 12,
                        marginTop: 18,
                      }}
                    >
                      {new Date(item.created_at).toLocaleDateString("zh-CN")}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      <footer className="footer">
        <span>OUR CINEMA · PRIVATE FILM CLUB</span>
        <span>MADE FOR FRIENDS, KEPT FOR MEMORIES</span>
      </footer>
    </main>
  );
}