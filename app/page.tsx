
"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Moon,
  Sun,
  Plus,
  Search,
  LayoutGrid,
  List,
  Clapperboard,
  LogOut,
  Pencil,
  Trash2,
  Star,
} from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import type { Film } from "@/lib/types";

const imageBase =
  process.env.NEXT_PUBLIC_TMDB_IMAGE_BASE ||
  "https://image.tmdb.org/t/p/w500";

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
};

export default function Home() {
  const [ready, setReady] = useState(false);
  const [allowed, setAllowed] = useState(false);

  const [nickname, setNickname] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [passInput, setPassInput] = useState("");

  const [films, setFilms] = useState<Film[]>([]);
  const [query, setQuery] = useState("");

  const [view, setView] = useState<"grid" | "table">("grid");
  const [theme, setTheme] = useState("dark");

  const [showAdd, setShowAdd] = useState(false);
  const [editingFilm, setEditingFilm] = useState<Film | null>(null);

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const [form, setForm] = useState<FilmForm>(emptyForm);

  const [tmdbQuery, setTmdbQuery] = useState("");
  const [tmdbResults, setTmdbResults] = useState<TMDBResult[]>([]);
  const [tmdbBusy, setTmdbBusy] = useState(false);
  const [selectedMovie, setSelectedMovie] = useState<number | null>(null);

  const supabase = supabaseBrowser();

  // 初始化主题、昵称和登录状态
  useEffect(() => {
    const savedTheme = localStorage.getItem("oc-theme") || "dark";

    setTheme(savedTheme);
    document.documentElement.dataset.theme = savedTheme;

    const savedName = localStorage.getItem("oc-nickname");

    if (savedName) {
      setNickname(savedName);
    }

    (async () => {
      const { data } = await supabase.auth.getSession();

      if (data.session?.user) {
        const r = await fetch("/api/me", {
          headers: {
            Authorization: `Bearer ${data.session.access_token}`,
          },
        });

        if (r.ok) {
          const j = await r.json();
          setAllowed(true);
          setNickname(j.nickname || savedName || "");
        }
      }

      setReady(true);
    })();
  }, []);

  // 登录
  async function enter(e: React.FormEvent) {
    e.preventDefault();

    setBusy(true);
    setMessage("");

    try {
      const { data, error } = await supabase.auth.signInAnonymously();

      if (error) throw error;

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
        throw new Error(j.error || "无法进入俱乐部");
      }

      localStorage.setItem("oc-nickname", j.nickname);

      setNickname(j.nickname);
      setAllowed(true);
      setPassInput("");

      await loadFilms();
    } catch (err: unknown) {
      setMessage(
        err instanceof Error ? err.message : "进入失败"
      );
    } finally {
      setBusy(false);
    }
  }

  // 获取登录凭证
 async function authHeaders(): Promise<Record<string, string>> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    return {};
  }

  return {
    Authorization: `Bearer ${session.access_token}`,
  };
}

  // 加载电影
  async function loadFilms() {
    const r = await fetch("/api/films", {
      headers: await authHeaders(),
    });

    if (r.ok) {
      const j = await r.json();
      setFilms(j.films || []);
    }
  }

  useEffect(() => {
    if (allowed) {
      loadFilms();
    }
  }, [allowed]);

  // TMDB 搜索：输入停止 350ms 后自动搜索
  useEffect(() => {
    const keyword = tmdbQuery.trim();

    if (!showAdd || !keyword) {
      setTmdbResults([]);
      setTmdbBusy(false);
      return;
    }

    let cancelled = false;

    const timer = window.setTimeout(async () => {
      setTmdbBusy(true);

      try {
        const r = await fetch(
          `/api/tmdb/search?query=${encodeURIComponent(keyword)}`
        );

        const j = await r.json();

        if (!r.ok) {
          throw new Error(j.error || "TMDB 搜索失败");
        }

        if (!cancelled) {
          setTmdbResults(j.results || []);
        }
      } catch (err) {
        if (!cancelled) {
          setTmdbResults([]);
        }
      } finally {
        if (!cancelled) {
          setTmdbBusy(false);
        }
      }
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tmdbQuery, showAdd]);

  // 选择 TMDB 电影，获取详细资料
  async function selectTMDBMovie(movie: TMDBResult) {
    setSelectedMovie(movie.id);
    setMessage("");

    try {
      const r = await fetch(`/api/tmdb/movie/${movie.id}`);
      const j = await r.json();

      if (!r.ok) {
        throw new Error(j.error || "获取电影详情失败");
      }

      const detail = j.movie || j.details || j;

      setForm({
        title: detail.title || movie.title || "",
        original_title:
          detail.original_title || movie.original_title || "",
        year: detail.year
          ? String(detail.year)
          : movie.release_date?.slice(0, 4) || "",
        tmdb_id: String(detail.id || movie.id),
        poster_path: detail.poster_path || movie.poster_path || "",
        overview: detail.overview || movie.overview || "",
        director: detail.director || "",
        country: detail.country || "",
        runtime: detail.runtime
          ? String(detail.runtime)
          : "",
      });

      setTmdbQuery("");
      setTmdbResults([]);
    } catch (err: unknown) {
      setMessage(
        err instanceof Error ? err.message : "获取电影详情失败"
      );
    } finally {
      setSelectedMovie(null);
    }
  }

  // 打开新增窗口
  function openAdd() {
    setEditingFilm(null);
    setForm(emptyForm);
    setTmdbQuery("");
    setTmdbResults([]);
    setMessage("");
    setShowAdd(true);
  }

  // 打开编辑窗口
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
    });

    setTmdbQuery("");
    setTmdbResults([]);
    setMessage("");
    setShowAdd(true);
  }

  // 新增或更新电影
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
      };

      const isEditing = !!editingFilm;

      const r = await fetch(
        isEditing
          ? `/api/films/${editingFilm.id}`
          : "/api/films",
        {
          method: isEditing ? "PATCH" : "POST",
          headers: {
            "Content-Type": "application/json",
            ...(await authHeaders()),
          },
          body: JSON.stringify(payload),
        }
      );

      const j = await r.json();

      if (!r.ok) {
        throw new Error(j.error || "保存失败");
      }

      if (isEditing) {
        setFilms((current) =>
          current.map((film) =>
            film.id === editingFilm.id
              ? j.film
              : film
            )
          );
        } else {
            setFilms((current) => [
              j.film,
               ...current,
              ]);
      }

      setShowAdd(false);
      setEditingFilm(null);
      setForm(emptyForm);
      setTmdbQuery("");
    } catch (err: unknown) {
      setMessage(
        err instanceof Error ? err.message : "保存失败"
      );
    } finally {
      setBusy(false);
    }
  }

  // 删除电影
  async function deleteFilm(film: Film) {
    const confirmed = window.confirm(
      `确定删除《${film.title}》吗？\n\n删除后，与这部电影关联的评分、观影记录、投票选项和评论等数据也可能被一并删除。此操作无法撤销。`
    );

    if (!confirmed) return;

    setMessage("");

    try {
      const r = await fetch(`/api/films/${film.id}`, {
        method: "DELETE",
        headers: await authHeaders(),
      });

      const j = await r.json();

      if (!r.ok) {
        throw new Error(j.error || "删除失败");
      }

      setFilms((current) =>
        current.filter((item) => item.id !== film.id)
      );
    } catch (err: unknown) {
      setMessage(
        err instanceof Error ? err.message : "删除失败"
      );
    }
  }

  // 切换主题
  function switchTheme() {
    const next = theme === "dark" ? "light" : "dark";

    setTheme(next);
    localStorage.setItem("oc-theme", next);
    document.documentElement.dataset.theme = next;
  }

  // 退出
  async function logout() {
    await supabase.auth.signOut();

    localStorage.removeItem("oc-nickname");

    setAllowed(false);
    setFilms([]);
  }

  // 本地搜索
  const filtered = useMemo(
    () =>
      films.filter((f) =>
        `${f.title} ${f.original_title || ""} ${f.director || ""}`
          .toLowerCase()
          .includes(query.toLowerCase())
      ),
    [films, query]
  );

  if (!ready) {
    return (
      <div className="login-wrap">
        <div className="eyebrow">OUR CINEMA · LOADING</div>
      </div>
    );
  }

  // 登录页面
  if (!allowed) {
    return (
      <main className="login-wrap">
        <form className="login-card stack" onSubmit={enter}>
          <div className="eyebrow">A PRIVATE FILM CLUB</div>

          <h1>OUR CINEMA</h1>

          <p>
            A little place for films, friends and memories.
            <br />
            输入俱乐部密码与昵称，进入我们的私人电影空间。
          </p>

          <input
            className="field"
            type="password"
            placeholder="俱乐部共享密码"
            value={passInput}
            onChange={(e) => setPassInput(e.target.value)}
            required
          />

          <input
            className="field"
            placeholder="你的昵称"
            maxLength={32}
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            required
          />

          {message && <div className="notice">{message}</div>}

          <button className="btn primary" disabled={busy}>
            {busy ? "正在进入…" : "ENTER THE CLUB ↗"}
          </button>

          <div className="eyebrow">
            PRIVATE · INVITATION ONLY
          </div>
        </form>
      </main>
    );
  }

  // 电影资料馆
  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <div className="brand">OUR CINEMA</div>
          <div className="eyebrow">A PRIVATE FILM CLUB</div>
        </div>

        <div className="top-actions">
          <span className="muted" style={{ fontSize: 13 }}>
            {nickname}
          </span>

          <button
            className="btn"
            onClick={switchTheme}
            aria-label="切换主题"
          >
            {theme === "dark" ? (
              <Sun size={16} />
            ) : (
              <Moon size={16} />
            )}
          </button>

          <button
            className="btn"
            onClick={logout}
            title="退出"
          >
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
            一座属于朋友们的私人电影资料馆。收藏想看的电影，
            记录看过的故事，也留下每个人不同的感受。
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

          <div style={{ fontSize: 13 }}>
            每一部电影，都是一次相遇。
          </div>
        </div>
      </section>

      <div className="section-head">
        <div>
          <div className="eyebrow">THE LIBRARY</div>
          <h2>电影收藏</h2>
        </div>

        <button className="btn primary" onClick={openAdd}>
          <Plus
            size={15}
            style={{
              verticalAlign: "middle",
              marginRight: 6,
            }}
          />
          添加电影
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
            placeholder="搜索电影、导演…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="tabs">
          <button
            className={`tab ${view === "grid" ? "active" : ""}`}
            onClick={() => setView("grid")}
          >
            <LayoutGrid size={16} />
          </button>

          <button
            className={`tab ${view === "table" ? "active" : ""}`}
            onClick={() => setView("table")}
          >
            <List size={16} />
          </button>
        </div>
      </div>

      {message && !showAdd && (
        <div className="notice">{message}</div>
      )}

      {filtered.length === 0 ? (
        <div className="empty">
          <Clapperboard size={28} />

          <p>
            {films.length === 0
              ? "电影库还空着。添加第一部电影，开启你们的收藏。"
              : "没有找到匹配的电影。"}
          </p>
        </div>
      ) : view === "grid" ? (
        <div className="poster-grid">
          {filtered.map((f) => (
            <article className="film-card" key={f.id}>
              <div className="poster">
                {f.poster_path ? (
                  <img
                    src={
                      f.poster_path.startsWith("http")
                        ? f.poster_path
                        : imageBase + f.poster_path
                    }
                    alt={f.title}
                  />
                ) : (
                  <div className="poster-placeholder">OC</div>
                )}
              </div>

              <div className="film-title" title={f.title}>
                {f.title}
              </div>

              <div className="film-meta">
                {f.year || "年份未知"}
                {f.country ? ` · ${f.country}` : ""}
              </div>

              {f.director && (
                <div
                  className="film-meta"
                  style={{ marginTop: 4 }}
                >
                  导演：{f.director}
                </div>
              )}

              {f.runtime && (
                <div className="film-meta" style={{ marginTop: 4 }}>
                  {f.runtime} 分钟
                </div>
              )}

              {(f.can_edit || f.can_delete) && (
  <div
    style={{
      display: "flex",
      gap: 8,
      marginTop: 12,
    }}
  >
    {f.can_edit && (
      <button
        className="btn"
        style={{ flex: 1, justifyContent: "center" }}
        onClick={() => openEdit(f)}
        title="编辑电影"
      >
        <Pencil size={14} />
        编辑
      </button>
    )}

    {f.can_delete && (
      <button
        className="btn"
        style={{ justifyContent: "center" }}
        onClick={() => deleteFilm(f)}
        title="删除电影"
      >
        <Trash2 size={14} />
      </button>
    )}
  </div>
)}
            </article>
          ))}
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>电影</th>
                <th>年份</th>
                <th>导演</th>
                <th>国家 / 地区</th>
                <th>添加时间</th>
                <th>管理</th>
              </tr>
            </thead>

            <tbody>
              {filtered.map((f) => (
                <tr key={f.id}>
                  <td>{f.title}</td>
                  <td>{f.year || "—"}</td>
                  <td>{f.director || "—"}</td>
                  <td>{f.country || "—"}</td>
                  <td>
                    {new Date(f.created_at).toLocaleDateString(
                      "zh-CN"
                    )}
                  </td>

                  <td>
                    {(f.can_edit || f.can_delete) ? (
  <div style={{ display: "flex", gap: 8 }}>
    {f.can_edit && (
      <button
        className="btn"
        onClick={() => openEdit(f)}
        title="编辑"
      >
        <Pencil size={14} />
      </button>
    )}

    {f.can_delete && (
      <button
        className="btn"
        onClick={() => deleteFilm(f)}
        title="删除"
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
      )}

      <footer className="footer">
        <span>OUR CINEMA · PRIVATE FILM CLUB</span>
        <span>MADE FOR FRIENDS, KEPT FOR MEMORIES</span>
      </footer>

      {/* 新增 / 编辑电影窗口 */}
      {showAdd && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setShowAdd(false);
            }
          }}
        >
          <form
            className="modal stack"
            onSubmit={saveFilm}
            style={{ maxHeight: "88vh", overflowY: "auto" }}
          >
            <div
              className="section-head"
              style={{ margin: "0 0 5px" }}
            >
              <div>
                <div className="eyebrow">
                  {editingFilm
                    ? "EDIT THE ARCHIVE"
                    : "ADD TO THE ARCHIVE"}
                </div>

                <h2>
                  {editingFilm ? "编辑电影资料" : "添加一部电影"}
                </h2>
              </div>

              <button
                type="button"
                className="btn"
                onClick={() => setShowAdd(false)}
              >
                ✕
              </button>
            </div>

            {/* TMDB 搜索 */}
            <div className="stack" style={{ gap: 8 }}>
              <div className="eyebrow">
                SEARCH TMDB · 自动获取电影资料
              </div>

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
                  placeholder="输入电影名称，例如 Inception / 盗梦空间"
                  value={tmdbQuery}
                  onChange={(e) => setTmdbQuery(e.target.value)}
                />

                {(tmdbBusy || tmdbResults.length > 0) && (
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
                              {movie.release_date?.slice(0, 4) ||
                                "年份未知"}
                              {movie.vote_average
                                ? ` · TMDB ${movie.vote_average.toFixed(1)}`
                                : ""}
                            </div>
                          </div>

                          {selectedMovie === movie.id && (
                            <span style={{ fontSize: 12 }}>
                              获取中…
                            </span>
                          )}
                        </button>
                      ))}
                  </div>
                )}
              </div>

              <div
                className="film-meta"
                style={{ lineHeight: 1.6 }}
              >
                输入片名后会自动搜索。选择结果即可自动填充电影资料；
                也可以直接手动填写。
              </div>
            </div>

            {message && <div className="notice">{message}</div>}

            {/* 电影信息表单 */}
            <div className="form-grid">
              <input
                className="field full"
                placeholder="电影名称 *"
                required
                value={form.title}
                onChange={(e) =>
                  setForm({ ...form, title: e.target.value })
                }
              />

              <input
                className="field full"
                placeholder="原始片名"
                value={form.original_title}
                onChange={(e) =>
                  setForm({
                    ...form,
                    original_title: e.target.value,
                  })
                }
              />

              <input
                className="field"
                placeholder="上映年份"
                type="number"
                value={form.year}
                onChange={(e) =>
                  setForm({ ...form, year: e.target.value })
                }
              />

              <input
                className="field"
                placeholder="国家 / 地区"
                value={form.country}
                onChange={(e) =>
                  setForm({ ...form, country: e.target.value })
                }
              />

              <input
                className="field"
                placeholder="导演"
                value={form.director}
                onChange={(e) =>
                  setForm({ ...form, director: e.target.value })
                }
              />

              <input
                className="field"
                placeholder="片长（分钟）"
                type="number"
                value={form.runtime}
                onChange={(e) =>
                  setForm({ ...form, runtime: e.target.value })
                }
              />

              <input
                className="field full"
                placeholder="海报路径或图片 URL"
                value={form.poster_path}
                onChange={(e) =>
                  setForm({ ...form, poster_path: e.target.value })
                }
              />

              <textarea
                className="field full"
                placeholder="电影简介"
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
                  src={
                    form.poster_path.startsWith("http")
                      ? form.poster_path
                      : imageBase + form.poster_path
                  }
                  alt="电影海报预览"
                  style={{
                    width: 72,
                    borderRadius: 5,
                    objectFit: "cover",
                  }}
                />

                <div style={{ fontSize: 12, color: "var(--muted)" }}>
                  海报预览
                </div>
              </div>
            )}

            <button className="btn primary" disabled={busy}>
              {busy
                ? "保存中…"
                : editingFilm
                  ? "保存修改"
                  : "保存电影"}
            </button>
          </form>
        </div>
      )}
    </main>
  );
}

