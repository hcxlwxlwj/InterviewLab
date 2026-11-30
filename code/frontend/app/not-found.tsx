import Link from 'next/link';
export default function NotFound() {
  return (
    <main id="main-content" className="empty-state">
      <h1>这个页面暂时找不到</h1>
      <Link className="button button-primary" href="/">
        返回首页
      </Link>
    </main>
  );
}
