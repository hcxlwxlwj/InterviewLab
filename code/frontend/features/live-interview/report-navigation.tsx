import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

export function ReportBackLink() {
  return (
    <Link className="report-back-link" href="/me/interviews">
      <ArrowLeft size={16} aria-hidden="true" />
      返回面试记录
    </Link>
  );
}

export function ReportNavigation({ id, current }: { id: string; current: 'overview' | 'practice' }) {
  return (
    <nav className="report-navigation" aria-label="报告页面导航">
      <Link href={`/reports/${id}`} aria-current={current === 'overview' ? 'page' : undefined}>
        报告总览
      </Link>
      <Link href={`/reports/${id}/practice`} aria-current={current === 'practice' ? 'page' : undefined}>
        逐题复盘
      </Link>
    </nav>
  );
}
