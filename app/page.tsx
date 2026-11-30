"use client";

import { memo, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Moon,
  Sun,
  Plus,
  Search,
  LayoutGrid,
  List,
  Clapperboard,
  LogOut,
  Bell,
  Pencil,
  Trash2,
} from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import {
  clearAllCaches,
  filmsAreFresh,
  invalidateDetail,
  loadFilms,
  patchFilmsStore,
  prefetchDetail,
  filmsStore,
  FILMS_CACHE_TTL_MS,
} from "@/lib/films-cache";
import { apiFetch, primeAuthToken, usePrimeAuthToken } from "@/lib/auth-client";
import type { Film } from "@/lib/types";

const imageBase =
  process.env.NEXT_PUBLIC_TMDB_IMAGE_BASE ||
  "https://image.tmdb.org/t/p/w500";


type NotificationItem = {
  id: string;
  type: "like" | "comment" | "reply";
  rating_id: string;
  comment_id: string | null;
  is_read: boolean;
  created_at: string;
  actor: {
    user_id: string;
    nickname: string;
    avatar_url: string | null;
  };
  film: {
    id: string;
    title: string;
    poster_path: string | null;
  } | null;
  comment_preview: string | null;
};

type TMDBResult = {
  id: number;
  title: string;
  original_title: string;
  release_date: string;
  overview: string;
  poster_path: string | null;
  vote_average?: number;
};

type FilmForm = {
  title: string;
  original_title: string;
  year: string;
  tmdb_id: string;
  poster_path: string;
  overview: string;
  director: string;
  country: string;
  runtime: string;
  genres: {
  id: number;
  name: string;
  name_zh: string;
}[];
};

const emptyForm: FilmForm = {
  title: "",
  original_title: "",
  year: "",
  tmdb_id: "",
  poster_path: "",
  overview: "",
  director: "",
  country: "",
  runtime: "",
  genres: [],
};

/**
 * 电影网格 / 表格单独抽成 memo 组件。
 *
 * 原因：整个首页是一个大组件，返回的 JSX 在一次状态变化时会整体重新创建。
 * 在「添加电影」弹窗里每敲一个字（tmdbQuery 变化），整片海报网格都会重渲染，
 * 配合 100+ 张海报就会明显卡顿。抽出来以后，只有 films/filtered 真的变了才重渲染。
 */
const PosterGrid = memo(function PosterGrid({
  films,
  view,
  onEdit,
  onDelete,
}: {
  films: Film[];
  view: "grid" | "table";
  onEdit: (film: Film) => void;
  onDelete: (film: Film) => void;
}) {
  if (view === "table") {
    return (
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>電影</th>
              <th>年份</th>
              <th>導演</th>
              <th>國家 / 地區</th>
              <th>添加者</th>
              <th>添加時間</th>
              <th>管理</th>
            </tr>
          </thead>

          <tbody>
            {films.map((f) => (
              <tr key={f.id}>
                <td>
                  <Link
                    href={`/films/${f.id}`}
                    onMouseEnter={() => prefetchDetail(String(f.id))}
                    onTouchStart={() => prefetchDetail(String(f.id))}
                    style={{ color: "inherit", textDecoration: "none" }}
                  >
                    {f.title}
                  </Link>
                </td>
                <td>{f.year || "—"}</td>
                <td>{f.director || "—"}</td>
                <td>{f.country || "—"}</td>
                <td>{f.added_by_nickname || "未知成员"}</td>
                <td>{new Date(f.created_at).toLocaleDateString("zh-CN")}</td>

                <td>
                  {f.can_edit || f.can_delete ? (
                    <div style={{ display: "flex", gap: 8 }}>
                      {f.can_edit && (
                        <button
                          className="btn"
                          onClick={() => onEdit(f)}
                          title="編輯"
                        >
                          <Pencil size={14} />
                        </button>
                      )}

                      {f.can_delete && (
                        <button
                          className="btn"
                          onClick={() => onDelete(f)}
                          title="刪除"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="poster-grid">
      {films.map((f) => (
        <article className="film-card" key={f.id}>
          <Link
            href={`/films/${f.id}`}
            onMouseEnter={() => prefetchDetail(String(f.id))}
            onTouchStart={() => prefetchDetail(String(f.id))}
            style={{
              display: "block",
              textDecoration: "none",
              color: "inherit",
            }}
          >
            <div className="poster">
              {f.poster_path ? (
                <img
                  src={posterUrl(f.poster_path)}
                  alt={f.title}
                  loading="lazy"
                  decoding="async"
                />
              ) : (
                <div className="poster-placeholder">OC</div>
              )}
            </div>
          </Link>

          <Link
            href={`/films/${f.id}`}
            onMouseEnter={() => prefetchDetail(String(f.id))}
            onTouchStart={() => prefetchDetail(String(f.id))}
            style={{ textDecoration: "none", color: "inherit" }}
          >
            <div className="film-title" title={f.title}>
              {f.title}
            </div>
          </Link>

          <div className="film-meta">
            {f.year || "年份未知"}
            {f.country ? ` · ${f.country}` : ""}
          </div>

          {f.director && (
            <div className="film-meta" style={{ marginTop: 4 }}>
              導演：{f.director}
            </div>
          )}

          {f.runtime && (
            <div className="film-meta" style={{ marginTop: 4 }}>
              {f.runtime} 分鐘
            </div>
          )}

          <div
            style={{
              marginTop: 7,
              fontFamily: "monospace",
              fontSize: 10,
              letterSpacing: "0.08em",
              color: "var(--muted)",
              opacity: 0.75,
            }}
          >
            ADDED BY ·{" "}
            {f.added_by ? (
              <Link
                href={`/members/${f.added_by}`}
                className="member-name-link"
              >
                {f.added_by_nickname || "未知成员"}
              </Link>
            ) : (
              "未知成员"
            )}
          </div>

          {(f.can_edit || f.can_delete) && (
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              {f.can_edit && (
                <button
                  className="btn"
                  style={{ flex: 1, justifyContent: "center" }}
                  onClick={() => onEdit(f)}
                  title="編輯電影"
                >
                  <Pencil size={14} />
                  編輯
                </button>
              )}

              {f.can_delete && (
                <button
                  className="btn"
                  style={{ justifyContent: "center" }}
                  onClick={() => onDelete(f)}
                  title="刪除電影"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          )}
        </article>
      ))}
    </div>
  );
});

function posterUrl(path: string) {
  return path.startsWith("http") ? path : imageBase + path;
}

export default function Home() {
  /**
   * 首屏状态：
   * - hasCache：内存里有电影列表（页内来回切换时用）
   * - hadSession：本地记得登录过（整页刷新后也能直接进资料馆）
   *
   * 注意：服务端渲染时 localStorage 不可用，hadSession 只能是 false，
   * 所以第一帧在服务端和客户端都是「未登录」状态，
   * 等挂载后再根据本地记录切换，避免 React 水合不匹配（418 错误）。
   */
  const hasCache = filmsAreFresh(FILMS_CACHE_TTL_MS);
  const [ready, setReady] = useState(hasCache);
  const [allowed, setAllowed] = useState(hasCache);

  usePrimeAuthToken();

  const [nickname, setNickname] = useState("");
  const [memberId, setMemberId] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [passInput, setPassInput] = useState("");

  // 列表快取放在共用模組，詳情頁返回時可立即顯示
  const [films, setFilms] = useState<Film[]>(filmsStore.list);
  const [filmsLoading, setFilmsLoading] = useState(
    filmsStore.list.length === 0
  );
  const [query, setQuery] = useState("");
  const [selectedGenres, setSelectedGenres] = useState<number[]>([]);

  const [view, setView] = useState<"grid" | "table">("grid");
  const [theme, setTheme] = useState("dark");

  const [showAdd, setShowAdd] = useState(false);
  const [editingFilm, setEditingFilm] = useState<Film | null>(null);

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  // 消息通知
const [notifications, setNotifications] = useState<NotificationItem[]>([]);
const [unreadCount, setUnreadCount] = useState(0);
const [showNotifications, setShowNotifications] = useState(false);

  const [form, setForm] = useState<FilmForm>(emptyForm);

  const [tmdbQuery, setTmdbQuery] = useState("");
  const [tmdbResults, setTmdbResults] = useState<TMDBResult[]>([]);
  const [tmdbBusy, setTmdbBusy] = useState(false);
  const [tmdbError, setTmdbError] = useState("");
  const [selectedMovie, setSelectedMovie] = useState<number | null>(null);

  const supabase = useMemo(() => supabaseBrowser(), []);


  // 初始化主題、昵稱和登入狀態
  useEffect(() => {
    const savedTheme = localStorage.getItem("oc-theme") || "dark";

    setTheme(savedTheme);
    document.documentElement.dataset.theme = savedTheme;

    const savedName = localStorage.getItem("oc-nickname");

    if (savedName) {
      setNickname(savedName);
    }

    (async () => {
      try {
        const { data } = await supabase.auth.getSession();

        primeAuthToken(data.session?.access_token);

        if (data.session?.user) {
          // 之前已经确认过身份：先放行，身份信息在后台补齐
          const hadSession =
            window.localStorage.getItem("oc-session") === "1";

          if (hasCache || hadSession) {
            setAllowed(true);
            setReady(true);
          }

          const r = await fetch("/api/me", {
            headers: {
              Authorization: `Bearer ${data.session.access_token}`,
            },
            cache: "no-store",
          });

          if (r.ok) {
            const j = await r.json();

            setNickname(j.nickname || savedName || "");
            setMemberId(j.user_id || "");
            setAllowed(true);

            window.localStorage.setItem("oc-session", "1");
          }
        }
      } catch (err) {
        console.error("初始化登入狀態失敗：", err);
      } finally {
        setReady(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 只要處於已登入狀態（刷新頁面、手動登入、從詳情頁返回）就載入電影
  useEffect(() => {
    if (allowed) {
      void loadFilmsFromCache();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);

  // 登录后加载通知
useEffect(() => {
  if (allowed) {
    loadNotifications();
  } else {
    setNotifications([]);
    setUnreadCount(0);
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [allowed]);

  // 登入
  async function enter(e: React.FormEvent) {
    e.preventDefault();

    setBusy(true);
    setMessage("");

    try {
      let { data, error } = await supabase.auth.getSession();

if (error) throw error;

if (!data.session) {
  const result = await supabase.auth.signInAnonymously();

  if (result.error) throw result.error;

  data = result.data;
}

      const r = await fetch("/api/enter", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          password: passInput,
          nickname: nameInput,
          accessToken: data.session?.access_token,
        }),
      });

      const j = await r.json();

      if (!r.ok) {
        throw new Error(j.error || "無法進入俱樂部");
      }

      localStorage.setItem("oc-nickname", j.nickname);
      localStorage.setItem("oc-session", "1");

      // 登录成功后立刻预热 token，后续所有交互都不用再等鉴权
      primeAuthToken(data.session?.access_token);

      setNickname(j.nickname);
      setPassInput("");
      setAllowed(true); // 觸發 allowed effect 載入電影

      // 身份信息和电影列表并行拉取
      void Promise.allSettled([
        fetch("/api/me", {
          headers: {
            Authorization: `Bearer ${data.session?.access_token}`,
          },
          cache: "no-store",
        }).then(async (meResponse) => {
          if (meResponse.ok) {
            const me = await meResponse.json();
            setMemberId(me.user_id || "");
          } else {
            setMemberId("");
          }
        }),
        loadFilms({ force: true }).then((nextFilms) => {
          setFilms(nextFilms);
          setFilmsLoading(false);
        }),
      ]);
    } catch (err: unknown) {
      setMessage(err instanceof Error ? err.message : "進入失敗");
    } finally {
      setBusy(false);
    }
  }



// 加载通知列表
async function loadNotifications() {
  try {
    const response = await apiFetch("/api/notifications");

    if (!response.ok) {
      throw new Error("获取通知失败");
    }

    const data = await response.json();

    setNotifications(data.notifications || []);
    setUnreadCount(data.unread_count || 0);
  } catch (error) {
    console.error("Load notifications error:", error);
  }
}


// 标记通知为已读

// 标记通知为已读
async function markNotificationRead(notificationId: string) {
  try {
    const response = await apiFetch("/api/notifications", {
      method: "PATCH",
      body: JSON.stringify({
        notification_id: notificationId,
      }),
    });

    if (!response.ok) {
      throw new Error("标记通知已读失败");
    }

    const target = notifications.find(
      (item) => item.id === notificationId && !item.is_read
    );

    setNotifications((current) =>
      current.map((item) =>
        item.id === notificationId
          ? { ...item, is_read: true }
          : item
      )
    );

    if (target) {
      setUnreadCount((current) => Math.max(0, current - 1));
    }
  } catch (error) {
    console.error("Mark notification read error:", error);
  }
}

// 全部标记为已读
async function markAllNotificationsRead() {
  try {
    const response = await apiFetch("/api/notifications", {
      method: "PATCH",
      body: JSON.stringify({
        mark_all: true,
      }),
    });

    if (!response.ok) {
      throw new Error("全部标记已读失败");
    }

    setNotifications((current) =>
      current.map((item) => ({ ...item, is_read: true }))
    );

    setUnreadCount(0);
  } catch (error) {
    console.error("Mark all notifications read error:", error);
  }
}

  // 載入電影：有快取時背景刷新（不顯示 loading），沒快取才顯示載入畫面
  async function loadFilmsFromCache() {
    // 命中快取：立刻渲染，完全不显示 loading（从详情页/个人主页返回时就是「秒回」）
    if (filmsAreFresh()) {
      setFilms(filmsStore.list);
      setFilmsLoading(false);
      return;
    }

    if (filmsStore.list.length === 0) {
      setFilmsLoading(true);
    }

    try {
      const nextFilms = await loadFilms();

      setFilms(nextFilms);
      setMessage("");
    } catch (err) {
      if (err instanceof Error && err.message === "UNAUTHORIZED") {
        setAllowed(false);
        setFilms([]);
        setMessage("登入已失效，请重新进入俱乐部。");
        return;
      }

      console.error("加载电影库失败：", err);

      // 有旧数据就不要打断浏览，只提示刷新失败
      if (filmsStore.list.length === 0) {
        setMessage("电影库加载失败，请刷新页面重试。");
      }
    } finally {
      setFilmsLoading(false);
    }
  }

  // 重新拉取全量列表（新增 / 编辑 / 删除后使用）
  async function reloadFilms() {
    try {
      const nextFilms = await loadFilms({ force: true });
      setFilms(nextFilms);
    } catch (err) {
      console.error("刷新电影库失败：", err);
    }
  }

  // TMDB 搜索：輸入停止 320ms 後自動搜索
  useEffect(() => {
    const keyword = tmdbQuery.trim();

    if (!showAdd || !keyword) {
      setTmdbResults([]);
      setTmdbBusy(false);
      setTmdbError("");
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    setTmdbBusy(true);
    setTmdbError("");

    const timer = window.setTimeout(async () => {
      try {
        const r = await fetch(
          `/api/tmdb/search?query=${encodeURIComponent(keyword)}`,
          { signal: controller.signal, cache: "no-store" }
        );

        const j = await r.json();

        if (cancelled) return;

        if (!r.ok) {
          // 关键修复：以前这里把错误吞掉了，界面看起来就是「完全没反应」
          setTmdbResults([]);
          setTmdbError(j.error || `TMDB 搜索失敗（${r.status}）`);
          return;
        }

        setTmdbResults(j.results || []);
        setTmdbError(
          (j.results || []).length === 0 ? "沒有找到匹配的電影。" : ""
        );
      } catch (err) {
        if (cancelled || (err as Error).name === "AbortError") return;

        setTmdbResults([]);
        setTmdbError("TMDB 搜索失敗，請檢查網絡或稍後重試。");
      } finally {
        if (!cancelled) {
          setTmdbBusy(false);
        }
      }
    }, 320);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [tmdbQuery, showAdd]);

  // 選擇 TMDB 電影，獲取詳細資料
  async function selectTMDBMovie(movie: TMDBResult) {
    setSelectedMovie(movie.id);
    setMessage("");

    try {
      const r = await fetch(`/api/tmdb/movie/${movie.id}`, {
        cache: "no-store",
      });
      const j = await r.json();

      if (!r.ok) {
        throw new Error(j.error || "獲取電影詳情失敗");
      }

      const detail = j.movie || j.details || j;

      setForm({
        title: detail.title || movie.title || "",
        original_title: detail.original_title || movie.original_title || "",
        year: detail.year
          ? String(detail.year)
          : movie.release_date?.slice(0, 4) || "",
        tmdb_id: String(detail.id || movie.id),
        poster_path: detail.poster_path || movie.poster_path || "",
        overview: detail.overview || movie.overview || "",
        director: detail.director || "",
        country: detail.country || "",
        runtime: detail.runtime ? String(detail.runtime) : "",
        genres: detail.genres || [],
      });

      setTmdbQuery("");
      setTmdbResults([]);
    } catch (err: unknown) {
      setMessage(err instanceof Error ? err.message : "獲取電影詳情失敗");
    } finally {
      setSelectedMovie(null);
    }
  }

  // 打開新增視窗
  function openAdd() {
    setEditingFilm(null);
    setForm(emptyForm);
    setTmdbQuery("");
    setTmdbResults([]);
    setTmdbError("");
    setMessage("");
    setShowAdd(true);
  }

  // 打開編輯視窗
  function openEdit(film: Film) {
    setEditingFilm(film);

    setForm({
      title: film.title || "",
      original_title: film.original_title || "",
      year: film.year ? String(film.year) : "",
      tmdb_id: film.tmdb_id ? String(film.tmdb_id) : "",
      poster_path: film.poster_path || "",
      overview: film.overview || "",
      director: film.director || "",
      country: film.country || "",
      runtime: film.runtime ? String(film.runtime) : "",
      genres: film.genres || [],
    });

    setTmdbQuery("");
    setTmdbResults([]);
    setMessage("");
    setShowAdd(true);
  }

  // 關閉新增 / 編輯視窗
  function closeModal() {
    setShowAdd(false);
    setEditingFilm(null);
    setForm(emptyForm);
    setTmdbQuery("");
    setTmdbResults([]);
    setTmdbError("");
    setMessage("");
  }

  // 新增或更新電影
  async function saveFilm(e: React.FormEvent) {
    e.preventDefault();

    setBusy(true);
    setMessage("");

    try {
      const payload = {
        ...form,
        year: form.year ? Number(form.year) : null,
        tmdb_id: form.tmdb_id ? Number(form.tmdb_id) : null,
        runtime: form.runtime ? Number(form.runtime) : null,
        genres: form.genres || [],
      };

      const target = editingFilm;

      const r = await apiFetch(
        target ? `/api/films/${target.id}` : "/api/films",
        {
          method: target ? "PATCH" : "POST",
          body: JSON.stringify(payload),
        }
      );

      const j = await r.json();

      if (!r.ok) {
        throw new Error(j.error || "保存失敗");
      }

      if (target) {
        // 電影資料已改動，讓該電影的詳情快取失效
        invalidateDetail(target.id);

        setFilms(
          patchFilmsStore((current) =>
            current.map((film) => (film.id === target.id ? j.film : film))
          )
        );
      } else {
        setFilms(patchFilmsStore((current) => [j.film, ...current]));
      }

      closeModal();
    } catch (err: unknown) {
      setMessage(err instanceof Error ? err.message : "保存失敗");
    } finally {
      setBusy(false);
    }
  }

  // 刪除電影
  async function deleteFilm(film: Film) {
    const confirmed = window.confirm(
      `確定刪除《${film.title}》嗎？\n\n刪除後，與這部電影關聯的評分、觀影記錄、投票選項和評論等數據也可能被一併刪除。此操作無法撤銷。`
    );

    if (!confirmed) return;

    setMessage("");

    try {
      const r = await apiFetch(`/api/films/${film.id}`, {
        method: "DELETE",
      });

      const j = await r.json();

      if (!r.ok) {
        throw new Error(j.error || "刪除失敗");
      }

      invalidateDetail(film.id);

      setFilms(
        patchFilmsStore((current) =>
          current.filter((item) => item.id !== film.id)
        )
      );
    } catch (err: unknown) {
      setMessage(err instanceof Error ? err.message : "刪除失敗");
    }
  }

  // 切換主題
  function switchTheme() {
    const next = theme === "dark" ? "light" : "dark";

    setTheme(next);
    localStorage.setItem("oc-theme", next);
    document.documentElement.dataset.theme = next;
  }

  // 退出：清空所有與帳號相關的狀態，避免換帳號後殘留
  async function logout() {
    await supabase.auth.signOut();

    localStorage.removeItem("oc-nickname");
    localStorage.removeItem("oc-session");

    clearAllCaches();
    primeAuthToken(null);

    setAllowed(false);
    setFilms([]);
    setFilmsLoading(true);
    setNickname("");
    setMemberId("");
    setNameInput("");
    setPassInput("");
    setQuery("");
    setMessage("");
    closeModal();
  }

  const availableGenres = useMemo(() => {
  const genreMap = new Map<
    number,
    { id: number; name: string; name_zh: string }
  >();

  films.forEach((film) => {
    (film.genres || []).forEach((genre) => {
      if (!genreMap.has(genre.id)) {
        genreMap.set(genre.id, genre);
      }
    });
  });

  return Array.from(genreMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
}, [films]);

  // 本地搜索
const filtered = useMemo(() => {
  const keyword = query.trim().toLowerCase();

  return films.filter((f) => {
    const matchesKeyword =
      !keyword ||
      `${f.title} ${f.original_title || ""} ${f.director || ""}`
        .toLowerCase()
        .includes(keyword);

    const matchesGenre =
      selectedGenres.length === 0 ||
      (f.genres || []).some((genre) =>
        selectedGenres.includes(genre.id)
      );

    return matchesKeyword && matchesGenre;
  });
}, [films, query, selectedGenres]);

  // 等待登入狀態初始化完成
if (!ready) {
  return (
    <main
      className="login-wrap"
      style={{ background: "var(--bg)" }}
    >
      <div className="eyebrow">OUR CINEMA · LOADING</div>
    </main>
  );
}

// 登入頁面
  if (!allowed) {
    return (
      <main className="login-wrap">
        <form className="login-card stack" onSubmit={enter}>
          <div className="eyebrow">A PRIVATE FILM CLUB</div>

          <h1>OUR CINEMA</h1>

          <p>
            A little place for films, friends and memories.
            <br />
            輸入俱樂部密碼與昵稱，進入我們的私人電影空間。
          </p>

          <input
            className="field"
            type="password"
            placeholder="俱樂部共享密碼"
            value={passInput}
            onChange={(e) => setPassInput(e.target.value)}
            required
          />

          <input
            className="field"
            placeholder="你的昵稱"
            maxLength={32}
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            required
          />

          {message && <div className="notice">{message}</div>}

          <button className="btn primary" disabled={busy}>
            {busy ? "正在進入…" : "ENTER THE CLUB ↗"}
          </button>

          <div className="eyebrow">PRIVATE · INVITATION ONLY</div>
        </form>
      </main>
    );
  }

  // 電影資料館
  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <div className="brand">OUR CINEMA</div>
          <div className="eyebrow">A PRIVATE FILM CLUB</div>
        </div>

        <div className="top-actions">
 
 
<div
  className="notification-wrapper"
  style={{
    position: "relative",
    display: "flex",
    alignItems: "center",
    height: "100%",
  }}
>
  <button
  type="button"
  aria-label="消息通知"
  title="消息通知"
  onClick={() => setShowNotifications((current) => !current)}
  style={{
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    lineHeight: 1,
    padding: 0,
    marginRight: 2,
    border: "none",
    outline: "none",
    background: "none",
    boxShadow: "none",
    color: "inherit",
    cursor: "pointer",
  }}
>
  <Bell
  size={16}
  strokeWidth={1.6}
  style={{ display: "block" }}
/>

  {unreadCount > 0 && (
    <span className="notification-badge">
      {unreadCount > 99 ? "99+" : unreadCount}
    </span>
  )}
</button>

  {showNotifications && (
    <div className="notification-panel">
      <div className="notification-panel-header">
        <strong>消息通知</strong>

        {unreadCount > 0 && (
          <button
            type="button"
            className="notification-mark-all"
            onClick={markAllNotificationsRead}
          >
            全部已读
          </button>
        )}
      </div>

      <div className="notification-list">
        {notifications.length === 0 ? (
          <div className="notification-empty">
            暂无消息
          </div>
        ) : (
          notifications.map((item) => (
            <button
              type="button"
              key={item.id}
              className={`notification-item ${
                item.is_read ? "" : "unread"
              }`}
              onClick={() => {
                if (!item.is_read) {
                  markNotificationRead(item.id);
                }

                setShowNotifications(false);

                window.location.href =
                  `/films/${item.film?.id || ""}#rating-${item.rating_id}`;
              }}
            >
              <div className="notification-avatar">
                {item.actor.avatar_url ? (
                  <img
                    src={item.actor.avatar_url}
                    alt=""
                  />
                ) : (
                  item.actor.nickname.slice(0, 1)
                )}
              </div>

              <div className="notification-content">
                <div className="notification-text">
                  <strong>{item.actor.nickname}</strong>

                  {item.type === "like" && " 赞了你的影评"}
                  {item.type === "comment" && " 评论了你的影评"}
                  {item.type === "reply" && " 回复了你的评论"}
                </div>

                <div className="notification-film">
                  {item.film?.title || "电影"}
                </div>

                {item.comment_preview && (
                  <div className="notification-preview">
                    {item.comment_preview}
                  </div>
                )}

                <div className="notification-time">
                  {new Date(item.created_at).toLocaleString("zh-CN")}
                </div>
              </div>

              {!item.is_read && (
                <span className="notification-unread-dot" />
              )}
            </button>
          ))
        )}
      </div>
    </div>
  )}
</div>

  <Link
    href={memberId ? `/members/${memberId}` : "#"}
    className="member-name-link"
    style={{
      fontSize: 13,
      textDecoration: "none",
      cursor: memberId ? "pointer" : "default",
    }}
    aria-label="进入个人主页"
    onClick={(e) => {
      if (!memberId) e.preventDefault();
    }}
  >
    {nickname}
  </Link>

          <button className="btn" onClick={switchTheme} aria-label="切換主題">
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>

          <button className="btn" onClick={logout} title="退出">
            <LogOut size={16} />
          </button>
        </div>
      </header>

      <section className="hero">
        <div>
          <div className="eyebrow">THE SHARED FILM ARCHIVE</div>

          <h1>
            Films bring
            <br />
            us together.
          </h1>

          <p>
            一座屬於朋友們的私人電影資料館。收藏想看的電影，
            記錄看過的故事，也留下每個人不同的感受。
          </p>
        </div>

        <div className="hero-note">
          <div className="eyebrow">THE COLLECTION</div>

          <div
            style={{
              fontSize: 32,
              fontFamily: "Georgia,serif",
              margin: "8px 0",
            }}
          >
            {films.length.toString().padStart(2, "0")}{" "}
            <span
              style={{
                fontSize: 14,
                color: "var(--muted)",
              }}
            >
              FILMS
            </span>
          </div>

          <div style={{ fontSize: 13 }}>每一部電影，都是一次相遇。</div>
        </div>
      </section>

      <div className="section-head">
        <div>
          <div className="eyebrow">THE LIBRARY</div>
          <h2>電影收藏</h2>
        </div>

        <button className="btn primary" onClick={openAdd}>
          <Plus
            size={15}
            style={{
              verticalAlign: "middle",
              marginRight: 6,
            }}
          />
          添加電影
        </button>
      </div>

      <div className="toolbar">
        <div className="search">
          <Search
            size={16}
            style={{
              position: "absolute",
              left: 12,
              top: 13,
              color: "var(--muted)",
            }}
          />

          <input
            className="field"
            style={{ paddingLeft: 38 }}
            placeholder="搜索電影、導演…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="tabs">
          <button
            className={`tab ${view === "grid" ? "active" : ""}`}
            onClick={() => setView("grid")}
            aria-label="網格視圖"
          >
            <LayoutGrid size={16} />
          </button>

          <button
            className={`tab ${view === "table" ? "active" : ""}`}
            onClick={() => setView("table")}
            aria-label="列表視圖"
          >
            <List size={16} />
          </button>
        </div>
      </div>

        <div className="genre-filters">
          <button
            className={`genre-chip ${
              selectedGenres.length === 0 ? "active" : ""
            }`}
            onClick={() => setSelectedGenres([])}
          >
            全部类型
          </button>

          {availableGenres.map((genre) => (
            <button
              key={genre.id}
              className={`genre-chip ${
                selectedGenres.includes(genre.id) ? "active" : ""
              }`}
              onClick={() =>
                setSelectedGenres((current) =>
                  current.includes(genre.id)
                    ? current.filter((id) => id !== genre.id)
                    : [...current, genre.id]
                )
              }
            >
              {genre.name} · {genre.name_zh}
            </button>
          ))}
        </div>

      {message && !showAdd && <div className="notice">{message}</div>}

      {filmsLoading && films.length === 0 ? (
        <div className="empty">
          <Clapperboard size={28} />
          <p>正在加載電影收藏…</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="empty">
          <Clapperboard size={28} />
          <p>
            {films.length === 0
              ? "電影庫還空著。添加第一部電影，開啟你們的收藏。"
              : "沒有找到匹配的電影。"}
          </p>
        </div>
      ) : (
        <PosterGrid
          films={filtered}
          view={view}
          onEdit={openEdit}
          onDelete={deleteFilm}
        />
      )}

      <footer className="footer">
        <span>OUR CINEMA · PRIVATE FILM CLUB</span>
        <span>MADE FOR FRIENDS, KEPT FOR MEMORIES</span>
      </footer>

      {/* 新增 / 編輯電影視窗 */}
      {showAdd && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              closeModal();
            }
          }}
        >
          <form
            className="modal stack"
            onSubmit={saveFilm}
            style={{ maxHeight: "88vh", overflowY: "auto" }}
          >
            <div className="section-head" style={{ margin: "0 0 5px" }}>
              <div>
                <div className="eyebrow">
                  {editingFilm ? "EDIT THE ARCHIVE" : "ADD TO THE ARCHIVE"}
                </div>

                <h2>{editingFilm ? "編輯電影資料" : "添加一部電影"}</h2>
              </div>

              <button type="button" className="btn" onClick={closeModal}>
                ✕
              </button>
            </div>

            {/* TMDB 搜索 */}
            <div className="stack" style={{ gap: 8 }}>
              <div className="eyebrow">SEARCH TMDB · 自動獲取電影資料</div>

              <div style={{ position: "relative" }}>
                <Search
                  size={16}
                  style={{
                    position: "absolute",
                    left: 12,
                    top: 13,
                    color: "var(--muted)",
                  }}
                />

                <input
                  className="field"
                  style={{ paddingLeft: 38 }}
                  placeholder="輸入電影名稱，例如 Inception / 盜夢空間"
                  value={tmdbQuery}
                  onChange={(e) => setTmdbQuery(e.target.value)}
                />

                {(tmdbBusy || tmdbResults.length > 0 || tmdbError) && (
                  <div
                    style={{
                      position: "absolute",
                      zIndex: 20,
                      top: "calc(100% + 5px)",
                      left: 0,
                      right: 0,
                      maxHeight: 340,
                      overflowY: "auto",
                      background: "var(--panel, var(--bg))",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      boxShadow: "0 12px 30px rgba(0,0,0,.2)",
                    }}
                  >
                    {tmdbBusy && (
                      <div
                        style={{
                          padding: 14,
                          fontSize: 13,
                          color: "var(--muted)",
                        }}
                      >
                        正在搜索 TMDB…
                      </div>
                    )}

                    {!tmdbBusy && tmdbError && (
                      <div
                        style={{
                          padding: 14,
                          fontSize: 12,
                          lineHeight: 1.7,
                          color: "var(--muted)",
                        }}
                      >
                        {tmdbError}
                      </div>
                    )}

                    {!tmdbBusy &&
                      tmdbResults.map((movie) => (
                        <button
                          key={movie.id}
                          type="button"
                          disabled={selectedMovie !== null}
                          onClick={() => selectTMDBMovie(movie)}
                          style={{
                            display: "flex",
                            width: "100%",
                            gap: 12,
                            padding: 10,
                            textAlign: "left",
                            border: 0,
                            borderBottom: "1px solid var(--border)",
                            background: "transparent",
                            color: "inherit",
                            cursor: "pointer",
                            alignItems: "center",
                          }}
                        >
                          <div
                            style={{
                              width: 44,
                              height: 64,
                              flexShrink: 0,
                              background: "var(--border)",
                              borderRadius: 4,
                              overflow: "hidden",
                            }}
                          >
                            {movie.poster_path && (
                              <img
                                src={imageBase + movie.poster_path}
                                alt=""
                                style={{
                                  width: "100%",
                                  height: "100%",
                                  objectFit: "cover",
                                }}
                              />
                            )}
                          </div>

                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontSize: 14, fontWeight: 600 }}>
                              {movie.title}
                            </div>

                            <div
                              style={{
                                fontSize: 12,
                                color: "var(--muted)",
                                marginTop: 4,
                              }}
                            >
                              {movie.original_title}
                            </div>

                            <div
                              style={{
                                fontSize: 12,
                                color: "var(--muted)",
                                marginTop: 4,
                              }}
                            >
                              {movie.release_date?.slice(0, 4) || "年份未知"}
                              {movie.vote_average
                                ? ` · TMDB ${movie.vote_average.toFixed(1)}`
                                : ""}
                            </div>
                          </div>

                          {selectedMovie === movie.id && (
                            <span style={{ fontSize: 12 }}>獲取中…</span>
                          )}
                        </button>
                      ))}
                  </div>
                )}
              </div>

              <div className="film-meta" style={{ lineHeight: 1.6 }}>
                輸入片名後會自動搜索。選擇結果即可自動填充電影資料；
                也可以直接手動填寫。
              </div>
            </div>

            {message && <div className="notice">{message}</div>}

            {/* 電影信息表單 */}
            <div className="form-grid">
              <input
                className="field full"
                placeholder="電影名稱 *"
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />

              <input
                className="field full"
                placeholder="原始片名"
                value={form.original_title}
                onChange={(e) =>
                  setForm({ ...form, original_title: e.target.value })
                }
              />

              <input
                className="field"
                placeholder="上映年份"
                type="number"
                value={form.year}
                onChange={(e) => setForm({ ...form, year: e.target.value })}
              />

              <input
                className="field"
                placeholder="國家 / 地區"
                value={form.country}
                onChange={(e) => setForm({ ...form, country: e.target.value })}
              />

              <input
                className="field"
                placeholder="導演"
                value={form.director}
                onChange={(e) =>
                  setForm({ ...form, director: e.target.value })
                }
              />

              <input
                className="field"
                placeholder="片長（分鐘）"
                type="number"
                value={form.runtime}
                onChange={(e) => setForm({ ...form, runtime: e.target.value })}
              />

              <input
                className="field full"
                placeholder="海報路徑或圖片 URL"
                value={form.poster_path}
                onChange={(e) =>
                  setForm({ ...form, poster_path: e.target.value })
                }
              />

              <textarea
                className="field full"
                placeholder="電影簡介"
                rows={4}
                value={form.overview}
                onChange={(e) =>
                  setForm({ ...form, overview: e.target.value })
                }
              />
            </div>

            {form.poster_path && (
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 12,
                }}
              >
                <img
                  src={posterUrl(form.poster_path)}
                  alt="電影海報預覽"
                  style={{
                    width: 72,
                    borderRadius: 5,
                    objectFit: "cover",
                  }}
                />

                <div style={{ fontSize: 12, color: "var(--muted)" }}>
                  海報預覽
                </div>
              </div>
            )}

            <button className="btn primary" disabled={busy}>
              {busy ? "保存中…" : editingFilm ? "保存修改" : "保存電影"}
            </button>
          </form>
        </div>
      )}
    </main>
  );
}