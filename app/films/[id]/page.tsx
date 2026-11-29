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
  Heart,
  MessageCircle,
} from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import {
  detailCache,
  filmsStore,
  type DetailFilm,
  type DetailPayload,
  type Rating,
} from "@/lib/films-cache";

type InteractionData = {
  likesCount: number;
  likedByMe: boolean;
  commentsCount: number;
  likers: {
    user_id: string;
    nickname: string;
    avatar_url: string | null;
  }[];
  saving: boolean;
};

type RatingComment = {
  id: string;
  rating_id: string;
  user_id: string;
  parent_id: string | null;
  content: string;
  created_at: string;
  nickname: string;
  avatar_url: string | null;
  member_id: string;
  is_mine: boolean;
  is_deleted: boolean;
};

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
  const [interactionData, setInteractionData] = useState<
  Record<string, InteractionData>
>({});

const [expandedComments, setExpandedComments] = useState<
  Record<string, boolean>
>({});

const [commentsData, setCommentsData] = useState<
  Record<string, RatingComment[]>
>({});

// 当前每篇影评正在回复哪条评论
const [replyTarget, setReplyTarget] = useState<
  Record<string, string | null>
>({});

// 每条评论或回复各自的回复草稿
const [replyDrafts, setReplyDrafts] = useState<
  Record<string, string>
>({});

// 回复发送状态
const [replySending, setReplySending] = useState<
  Record<string, boolean>
>({});

// 评论删除状态
const [commentDeleting, setCommentDeleting] = useState<
  Record<string, boolean>
>({});

const [commentsLoading, setCommentsLoading] = useState<
  Record<string, boolean>
>({});

const [commentDrafts, setCommentDrafts] = useState<
  Record<string, string>
>({});

const [commentSending, setCommentSending] = useState<
  Record<string, boolean>
>({});

const likeQueueRef = useRef<
  Record<
    string,
    {
      desiredLiked: boolean;
      running: boolean;
    }
  >
>({});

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

  const [isFavorite, setIsFavorite] = useState(
  () => detailCache.get(filmId)?.is_favorite ?? false
);

const [favoriteLoading, setFavoriteLoading] = useState(
  () => !detailCache.has(filmId)
);

const [favoriteSaving, setFavoriteSaving] = useState(false);

// 用户主动操作过收藏后，避免后台详情刷新覆盖操作结果
const favoriteTouched = useRef(false);

  // 用戶開始輸入後，背景刷新不再覆蓋他正在編輯的內容
  const formTouched = useRef(false);

  const supabase = useMemo(() => supabaseBrowser(), []);

  const authHeaders = useCallback(async () => {
    const { data } = await supabase.auth.getSession();

  console.log("SESSION CHECK:", {
    hasSession: !!data.session,
    hasAccessToken: !!data.session?.access_token,
    userId: data.session?.user?.id,
  });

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

  // 如果用户没有主动操作收藏，才使用服务器返回的状态
  if (!favoriteTouched.current) {
    setIsFavorite(Boolean(payload.is_favorite));
  }

  if (!formTouched.current) {
    const mine = (payload.ratings || []).find(
      (item) => item.is_mine
    );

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

      console.log("AUTH HEADER CHECK:", {
        hasAuthorization: !!headers.Authorization,
        authorizationPrefix: headers.Authorization?.slice(0, 7),
    });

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
  setFavoriteLoading(false);
}
  }, [authHeaders, filmId, applyDetail]);


// 加载单篇影评的点赞和评论数量
const loadInteraction = useCallback(
  async (ratingId: string) => {

    setCommentsLoading((current) => ({
    ...current,
    [ratingId]: true,
  }));

    try {
      const headers = await authHeaders();

      const [likesResponse, commentsResponse] = await Promise.all([
        fetch(`/api/ratings/${encodeURIComponent(ratingId)}/likes`, {
          headers,
        }),
        fetch(`/api/ratings/${encodeURIComponent(ratingId)}/comments`, {
          headers,
        }),
      ]);

      const likesData = await likesResponse.json();
      const commentsData = await commentsResponse.json();

      if (!likesResponse.ok) {
        throw new Error(likesData.error || "读取点赞信息失败。");
      }

      if (!commentsResponse.ok) {
        throw new Error(commentsData.error || "读取评论信息失败。");
      }

      setInteractionData((current) => ({
        ...current,
        [ratingId]: {
          likesCount: likesData.count || 0,
          likedByMe: Boolean(likesData.liked_by_me),
          commentsCount: commentsData.count || 0,
          likers: likesData.likers || [],
          saving: false,
        },
      }));

      // 同时缓存已经获取的评论，展开时不必重复请求
    setCommentsData((current) => ({
      ...current,
      [ratingId]: commentsData.comments || [],
      }));

    } catch (error) {
      console.error("Load interaction error:", error);
    }

    finally {
      setCommentsLoading((current) => ({
        ...current,
        [ratingId]: false,
      }));
    }

  },
  [authHeaders]
);

const loadComments = useCallback(
  async (ratingId: string) => {
    setCommentsLoading((current) => ({
      ...current,
      [ratingId]: true,
    }));

    try {
      const res = await fetch(
        `/api/ratings/${ratingId}/comments`,
        {
          headers: await authHeaders(),
        }
      );

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "评论加载失败");
      }

      setCommentsData((current) => ({
        ...current,
        [ratingId]: data.comments || [],
      }));
    } catch (error) {
      console.error("Load comments error:", error);
    } finally {
      setCommentsLoading((current) => ({
        ...current,
        [ratingId]: false,
      }));
    }
  },
  [authHeaders]
);

const submitComment = async (ratingId: string) => {
  const content = commentDrafts[ratingId]?.trim();

  if (!content || commentSending[ratingId]) return;

  setCommentSending((current) => ({
    ...current,
    [ratingId]: true,
  }));

  try {
    const response = await fetch(
      `/api/ratings/${encodeURIComponent(ratingId)}/comments`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await authHeaders()),
        },
        body: JSON.stringify({
          content,
          parent_id: null,
        }),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "评论发送失败。");
    }

    setCommentsData((current) => ({
      ...current,
      [ratingId]: [...(current[ratingId] || []), data.comment],
    }));

    setInteractionData((current) => ({
      ...current,
      [ratingId]: {
        ...current[ratingId],
        commentsCount: (current[ratingId]?.commentsCount || 0) + 1,
      },
    }));

    setCommentDrafts((current) => ({
      ...current,
      [ratingId]: "",
    }));
  } catch (error) {
    setMessage(
      error instanceof Error ? error.message : "评论发送失败。"
    );
  } finally {
    setCommentSending((current) => ({
      ...current,
      [ratingId]: false,
    }));
  }
};

const submitReply = async (
  ratingId: string,
  parentId: string
) => {
  const content = replyDrafts[parentId]?.trim();

  if (!content || replySending[parentId]) return;

  setReplySending((current) => ({
    ...current,
    [parentId]: true,
  }));

  try {
    const response = await fetch(
      `/api/ratings/${encodeURIComponent(ratingId)}/comments`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await authHeaders()),
        },
        body: JSON.stringify({
          content,
          parent_id: parentId,
        }),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "回复发送失败。");
    }

    setCommentsData((current) => ({
      ...current,
      [ratingId]: [
        ...(current[ratingId] || []),
        data.comment,
      ],
    }));

    setInteractionData((current) => ({
      ...current,
      [ratingId]: {
        ...current[ratingId],
        commentsCount: (current[ratingId]?.commentsCount || 0) + 1,
      },
    }));

    setReplyDrafts((current) => ({
      ...current,
      [parentId]: "",
    }));

    setReplyTarget((current) => ({
      ...current,
      [ratingId]: null,
    }));
  } catch (error) {
    setMessage(
      error instanceof Error ? error.message : "回复发送失败。"
    );
  } finally {
    setReplySending((current) => ({
      ...current,
      [parentId]: false,
    }));
  }
};

const deleteComment = async (
  ratingId: string,
  commentId: string
) => {
  if (commentDeleting[commentId]) return;

  const confirmed = window.confirm(
    "确定删除这条评论吗？删除后，下面的回复仍会保留。"
  );

  if (!confirmed) return;

  setCommentDeleting((current) => ({
    ...current,
    [commentId]: true,
  }));

  try {
    const response = await fetch(
      `/api/ratings/${encodeURIComponent(ratingId)}/comments`,
      {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          ...(await authHeaders()),
        },
        body: JSON.stringify({
          comment_id: commentId,
        }),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "删除评论失败。");
    }

    setCommentsData((current) => {
  const updatedComments = (current[ratingId] || []).map((comment) =>
    comment.id === commentId
      ? {
          ...comment,
          content: "该评论已删除",
          is_deleted: true,
        }
      : comment
  );

  const visibleCount = updatedComments.filter(
    (comment) => !comment.is_deleted
  ).length;

  setInteractionData((interactionCurrent) => ({
    ...interactionCurrent,
    [ratingId]: {
      ...interactionCurrent[ratingId],
      commentsCount: visibleCount,
    },
  }));

  return {
    ...current,
    [ratingId]: updatedComments,
  };
});
  } catch (error) {
    setMessage(
      error instanceof Error ? error.message : "删除评论失败。"
    );
  } finally {
    setCommentDeleting((current) => ({
      ...current,
      [commentId]: false,
    }));
  }
};

// 递归渲染评论及其所有层级的回复
const renderComment = (
  comment: RatingComment,
  ratingId: string,
  depth = 0
) => {
  const allComments = commentsData[ratingId] || [];

  const replies = allComments.filter(
    (item) => item.parent_id === comment.id
  );

  // 判断当前评论是否还有任何未删除的后代
const hasVisibleDescendant = (
  commentId: string,
  visited = new Set<string>()
): boolean => {
  if (visited.has(commentId)) return false;
  visited.add(commentId);

  const children = allComments.filter(
    (item) => item.parent_id === commentId
  );

  return children.some(
    (child) =>
      !child.is_deleted ||
      hasVisibleDescendant(child.id, visited)
  );
};

// 当前评论和它的所有后代都已删除时，不渲染整个分支
if (
  comment.is_deleted &&
  !hasVisibleDescendant(comment.id)
) {
  return null;
}

  const isReplying = replyTarget[ratingId] === comment.id;

  return (
    <div
      key={comment.id}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        marginLeft: Math.min(depth, 5) * 22,
        paddingLeft: depth > 0 ? 12 : 0,
        borderLeft:
          depth > 0
            ? "1px solid rgba(154, 147, 139, 0.3)"
            : "none",
      }}
    >
      {/* 当前评论 */}
      <div style={{ display: "flex", gap: 10 }}>
        {comment.avatar_url ? (
          <img
            src={comment.avatar_url}
            alt=""
            style={{
              width: 27,
              height: 27,
              flexShrink: 0,
              borderRadius: "50%",
              objectFit: "cover",
            }}
          />
        ) : (
          <div
            style={{
              width: 27,
              height: 27,
              flexShrink: 0,
              borderRadius: "50%",
              background: "var(--surface, #333)",
              display: "grid",
              placeItems: "center",
              fontSize: 11,
              color: "var(--muted)",
            }}
          >
            {comment.nickname?.slice(0, 1) || "?"}
          </div>
        )}

        <div style={{ minWidth: 0, flex: 1 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 9,
              flexWrap: "wrap",
            }}
          >
            <Link
              href={`/members/${comment.member_id}`}
              style={{
                fontFamily: "Arial, sans-serif",
                fontSize: 11,
                fontWeight: 600,
                color: "var(--text)",
                textDecoration: "none",
              }}
            >
              {comment.nickname}
            </Link>

            <span
              style={{
                fontFamily: "Arial, sans-serif",
                fontSize: 10,
                color: "var(--muted)",
                opacity: 0.75,
              }}
            >
              {new Date(comment.created_at).toLocaleDateString("zh-CN")}
            </span>
          </div>

          <p
            style={{
              margin: "5px 0 0",
              fontFamily: "Arial, 'Microsoft YaHei', sans-serif",
              fontSize: 12,
              lineHeight: 1.8,
              color: "var(--text)",
              opacity: comment.is_deleted ? 0.45 : 0.78,
              fontStyle: comment.is_deleted ? "italic" : "normal",
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
            }}
          >
            {comment.content}
          </p>

          {/* 回复和删除操作 */}
          <div
            style={{
              display: "flex",
              gap: 14,
              marginTop: 7,
            }}
          >
            {!comment.is_deleted && (
              <button
                type="button"
                onClick={() => {
                  setReplyTarget((current) => ({
                    ...current,
                    [ratingId]: isReplying ? null : comment.id,
                  }));
                }}
                style={{
                  border: "none",
                  background: "transparent",
                  padding: 0,
                  color: "var(--muted)",
                  fontSize: 10,
                  cursor: "pointer",
                }}
              >
                {isReplying ? "取消回复" : "回复"}
              </button>
            )}

            {comment.is_mine && !comment.is_deleted && (
              <button
                type="button"
                disabled={!!commentDeleting[comment.id]}
                onClick={() =>
                  void deleteComment(ratingId, comment.id)
                }
                style={{
                  border: "none",
                  background: "transparent",
                  padding: 0,
                  color: "var(--muted)",
                  fontSize: 10,
                  cursor: "pointer",
                  opacity: commentDeleting[comment.id] ? 0.4 : 1,
                }}
              >
                {commentDeleting[comment.id] ? "删除中..." : "删除"}
              </button>
            )}
          </div>

          {/* 当前评论的回复输入框 */}
          {isReplying && (
            <div style={{ marginTop: 12 }}>
              <textarea
                value={replyDrafts[comment.id] || ""}
                onChange={(e) =>
                  setReplyDrafts((current) => ({
                    ...current,
                    [comment.id]: e.target.value,
                  }))
                }
                placeholder={`回复 ${comment.nickname}...`}
                maxLength={5000}
                rows={2}
                style={{
                  width: "100%",
                  resize: "vertical",
                  border: "1px solid var(--border)",
                  outline: "none",
                  background: "transparent",
                  color: "var(--text)",
                  fontFamily: "Arial, 'Microsoft YaHei', sans-serif",
                  fontSize: 12,
                  lineHeight: 1.8,
                  padding: 8,
                  boxSizing: "border-box",
                }}
              />

              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  alignItems: "center",
                  gap: 12,
                  marginTop: 6,
                }}
              >
                <span style={{ fontSize: 10, color: "var(--muted)" }}>
                  {(replyDrafts[comment.id] || "").length}/5000
                </span>

                <button
                  type="button"
                  disabled={
                    !replyDrafts[comment.id]?.trim() ||
                    !!replySending[comment.id]
                  }
                  onClick={() =>
                    void submitReply(ratingId, comment.id)
                  }
                  style={{
                    border: "1px solid var(--border)",
                    background: "transparent",
                    color: "var(--text)",
                    padding: "5px 12px",
                    fontSize: 10,
                    cursor: "pointer",
                    opacity:
                      !replyDrafts[comment.id]?.trim() ||
                      replySending[comment.id]
                        ? 0.4
                        : 1,
                  }}
                >
                  {replySending[comment.id] ? "发送中..." : "回复"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 递归显示下一层回复 */}
      {replies.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 16,
          }}
        >
          {replies.map((reply) =>
            renderComment(reply, ratingId, depth + 1)
          )}
        </div>
      )}
    </div>
  );
};

// 当影评列表更新时，加载每篇影评的互动信息
useEffect(() => {
  ratings.forEach((item) => {
    loadInteraction(item.id);
  });
}, [ratings, loadInteraction]);

// 点赞或取消点赞


async function toggleRatingLike(ratingId: string) {
  const current = interactionData[ratingId];
  if (!current) return;

  const nextLiked = !current.likedByMe;

  // 更新最新的目标状态
  const queue = likeQueueRef.current[ratingId] ?? {
    desiredLiked: current.likedByMe,
    running: false,
  };

  queue.desiredLiked = nextLiked;
  likeQueueRef.current[ratingId] = queue;

  // 立即更新界面，不等待服务器
  setInteractionData((previous) => {
    const item = previous[ratingId];
    if (!item) return previous;

    return {
      ...previous,
      [ratingId]: {
        ...item,
        likedByMe: nextLiked,
        likesCount: Math.max(
          0,
          item.likesCount + (nextLiked ? 1 : -1)
        ),
        saving: true,
      },
    };
  });

  // 如果已有请求在执行，只更新目标状态，不重复启动请求
  if (queue.running) return;

  queue.running = true;

  // 记录服务器当前已确认的状态
  let serverLiked = current.likedByMe;

  try {
    while (serverLiked !== queue.desiredLiked) {
      const targetLiked = queue.desiredLiked;
      const headers = await authHeaders();

      const response = await fetch(
        `/api/ratings/${encodeURIComponent(ratingId)}/likes`,
        {
          method: targetLiked ? "POST" : "DELETE",
          headers,
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "点赞操作失败。");
      }

      serverLiked = targetLiked;
    }
  } catch (error) {
    // 请求失败：恢复为服务器最后确认的状态
    queue.desiredLiked = serverLiked;

    setInteractionData((previous) => {
      const item = previous[ratingId];
      if (!item) return previous;

      const countDifference =
        Number(serverLiked) - Number(item.likedByMe);

      return {
        ...previous,
        [ratingId]: {
          ...item,
          likedByMe: serverLiked,
          likesCount: Math.max(
            0,
            item.likesCount + countDifference
          ),
          saving: false,
        },
      };
    });

    setMessage(
      error instanceof Error ? error.message : "点赞操作失败。"
    );
  } finally {
    queue.running = false;

    setInteractionData((previous) => ({
      ...previous,
      [ratingId]: {
        ...previous[ratingId],
        saving: false,
      },
    }));

    delete likeQueueRef.current[ratingId];
  }
}

async function toggleFavorite() {
  if (favoriteSaving || favoriteLoading) return;

  const nextFavorite = !isFavorite;

  setFavoriteSaving(true);
  setMessage("");

  try {
    const headers = await authHeaders();

    const response = await fetch("/api/favorites", {
      method: nextFavorite ? "POST" : "DELETE",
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

    // 标记用户主动修改过收藏状态
    favoriteTouched.current = true;

    // 更新页面状态
    setIsFavorite(nextFavorite);

    // 同步更新详情缓存
    const cached = detailCache.get(filmId);

    if (cached) {
      detailCache.set(filmId, {
        ...cached,
        is_favorite: nextFavorite,
      });
    }
  } catch (error) {
    setMessage(
      error instanceof Error
        ? error.message
        : "操作失败，请稍后重试。"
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
                    <Link
  href={`/members/${item.user_id}`}
  style={{
    color: "var(--text)",
    textDecoration: "none",
    fontWeight: 600,
    transition: "color 0.2s ease",
  }}
  onMouseEnter={(e) => {
    e.currentTarget.style.color = "var(--accent2)";
  }}
  onMouseLeave={(e) => {
    e.currentTarget.style.color = "var(--text)";
  }}
>
  {item.nickname || "俱乐部成员"}
</Link>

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

<div
  style={{
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 18,
    minHeight: 22,
  }}
>
  {/* 左下角：点赞与评论 */}
  <div
    style={{
      display: "flex",
      alignItems: "center",
      gap: 14,
    }}
  >
    {interactionData[item.id] && (
      <>
        <button
          type="button"
          onClick={() => toggleRatingLike(item.id)}
          aria-label={
            interactionData[item.id].likedByMe
              ? "取消点赞"
              : "点赞"
          }
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            padding: 0,
            border: "none",
            background: "transparent",
            color: interactionData[item.id].likedByMe
              ? "#A9877F"
              : "#9A938B",
            fontSize: 11,
            fontWeight: 400,
            cursor: "pointer",
            opacity: 0.85,
          }}
        >
          <Heart
            size={14}
            strokeWidth={1.5}
            fill={
              interactionData[item.id].likedByMe
                ? "currentColor"
                : "none"
            }
          />
          <span>{interactionData[item.id].likesCount}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            const isExpanded = !!expandedComments[item.id];

            setExpandedComments((current) => ({
              ...current,
            [item.id]: !current[item.id],
         }));

        if (
            !isExpanded &&
            !commentsData[item.id] &&
            !commentsLoading[item.id]
        ) {
            void loadComments(item.id);
          }

      }}
          aria-label="展开或收起评论"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            padding: 0,
            border: "none",
            background: "transparent",
            color: "#9A938B",
            fontSize: 11,
            fontWeight: 400,
            cursor: "pointer",
          }}
        >
          <MessageCircle size={14} strokeWidth={1.5} />
          <span>{interactionData[item.id].commentsCount}</span>
        </button>
      </>
    )}
  </div>

  {/* 右下角：日期 */}
  {item.created_at && (
    <div
      className="muted"
      style={{
        fontSize: 12,
        margin: 0,
      }}
    >
      {new Date(item.created_at).toLocaleDateString("zh-CN")}
    </div>
  )}
</div>

        {expandedComments[item.id] && (
  <div
    style={{
      marginTop: 26,
      paddingTop: 20,
      borderTop: "1px solid rgba(154, 147, 139, 0.4)",
      width: "100%",
    }}
  >
    {/* 评论区标题 */}
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        marginBottom: 20,
      }}
    >
      <h4
        style={{
          margin: 0,
          fontFamily: "Georgia, 'Times New Roman', serif",
          fontSize: 12,
          fontWeight: 400,
          letterSpacing: "0.16em",
          color: "var(--text)",
          opacity: 0.8,
        }}
      >
        留言区
      </h4>

      <span
        style={{
          fontFamily: "Arial, sans-serif",
          fontSize: 10,
          letterSpacing: "0.08em",
          color: "var(--muted)",
        }}
      >
        {commentsData[item.id]?.filter((comment) => !comment.is_deleted).length || 0} COMMENTS
      </span>
    </div>

    {/* 加载状态 */}
    {commentsLoading[item.id] ? (
      <p
        style={{
          fontSize: 12,
          color: "var(--muted)",
          padding: "12px 0",
        }}
      >
        评论加载中...
      </p>
    ) : !commentsData[item.id]?.length ? (
  <p
    style={{
      fontSize: 12,
      color: "var(--muted)",
      padding: "12px 0",
      opacity: 0.75,
    }}
  >
    暂无评论，期待你的第一条留言
  </p>
) : (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 18,
        }}
      >
        {commentsData[item.id]
          .filter((comment) => !comment.parent_id)
          .map((comment) =>
          renderComment(comment, item.id)
        )}
      </div>
    )}

    <div
  style={{
    marginTop: 20,
    paddingTop: 14,
    borderTop: "1px solid rgba(154, 147, 139, 0.2)",
  }}
>
  <textarea
    value={commentDrafts[item.id] || ""}
    onChange={(e) =>
      setCommentDrafts((current) => ({
        ...current,
        [item.id]: e.target.value,
      }))
    }
    placeholder="写下你的想法..."
    maxLength={5000}
    rows={2}
    style={{
      width: "100%",
      resize: "vertical",
      border: "none",
      outline: "none",
      background: "transparent",
      color: "var(--text)",
      fontFamily: "Arial, 'Microsoft YaHei', sans-serif",
      fontSize: 12,
      lineHeight: 1.8,
      padding: "8px 0",
      boxSizing: "border-box",
    }}
  />

  <div
    style={{
      display: "flex",
      justifyContent: "flex-end",
      alignItems: "center",
      gap: 14,
    }}
  >
    <span style={{ fontSize: 10, color: "var(--muted)" }}>
      {(commentDrafts[item.id] || "").length}/5000
    </span>

    <button
      type="button"
      disabled={
        !commentDrafts[item.id]?.trim() ||
        !!commentSending[item.id]
      }
      onClick={() => void submitComment(item.id)}
      style={{
        border: "1px solid var(--border)",
        background: "transparent",
        color: "var(--text)",
        padding: "6px 14px",
        fontSize: 10,
        letterSpacing: "0.08em",
        cursor: "pointer",
        opacity:
          !commentDrafts[item.id]?.trim() ||
          commentSending[item.id]
            ? 0.4
            : 1,
      }}
    >
      {commentSending[item.id] ? "发送中..." : "发送"}
    </button>
  </div>
</div>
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