export default function Loading() {
  const block = {
    background: "var(--border, #333)",
    borderRadius: 6,
    opacity: 0.5,
  } as const;

  return (
    <main className="shell">
      <header className="topbar">
        <div style={{ ...block, width: 120, height: 36 }} />
        <div className="brand">OUR CINEMA</div>
      </header>

      <section
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(180px, 280px) 1fr",
          gap: 36,
          padding: "40px 0 55px",
          alignItems: "start",
        }}
      >
        <div style={{ ...block, width: "100%", aspectRatio: "2 / 3" }} />

        <div>
          <div style={{ ...block, width: 140, height: 14 }} />
          <div style={{ ...block, width: "60%", height: 46, marginTop: 18 }} />
          <div style={{ ...block, width: "35%", height: 16, marginTop: 22 }} />
          <div style={{ ...block, width: "80%", height: 14, marginTop: 36 }} />
          <div style={{ ...block, width: "75%", height: 14, marginTop: 10 }} />
          <div style={{ ...block, width: "60%", height: 14, marginTop: 10 }} />
        </div>
      </section>
    </main>
  );
}