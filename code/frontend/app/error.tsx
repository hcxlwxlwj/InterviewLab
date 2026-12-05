'use client';
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main id="main-content" className="empty-state">
      <h1>页面暂时没有加载成功</h1>
      <button className="button button-primary" onClick={reset}>
        重新加载
      </button>
    </main>
  );
}
