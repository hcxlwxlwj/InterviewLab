'use client';
import { JOBS, JOB_CATEGORIES } from '@interviewlab/backend/content';
import {
  ArrowDown,
  ArrowRight,
  ChevronRight,
  ClipboardCheck,
  FileText,
  MessageCircle,
  Play,
  RotateCcw,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';
import { Footer, Header, JobIcon } from '../components/shared';
import { Button } from '../components/ui/button';
export default function Home() {
  const [filter, setFilter] = useState('all');
  return (
    <>
      <Header />
      <main id="main-content" className="home-page">
        <section className="hero">
          <div className="hero-scene">
            <Image
              src="/images/interview-hero-wide.png"
              alt="暖黄色书桌场景，右侧是一台展示面试对话的浅青色笔记本电脑"
              fill
              priority
              sizes="100vw"
            />
            <div className="hero-product-preview" aria-hidden="true">
              <div className="product-preview-header">
                <span className="mini-brand">
                  <i />
                  <i />
                  <i />
                </span>
                <strong>前端开发 · 专业面</strong>
                <span>面试示例</span>
              </div>
              <div className="product-preview-body">
                <div className="product-question-list">
                  <span className="avatar avatar-mint">面</span>
                  <strong>请介绍你参与的项目，以及你负责的部分。</strong>
                  <p className="product-question-selected">你具体做了哪些工作？</p>
                  <p>为什么选择这个方案？</p>
                  <p>你是如何验证结果的？</p>
                </div>
                <div className="product-conversation">
                  <div className="product-question">你在这个项目中，具体负责了什么？</div>
                  <p>我负责商品列表和搜索筛选，接口由同学实现。我们先约定字段，再验证主要流程。</p>
                  <div className="product-input">
                    输入你的回答
                    <span>
                      <ArrowRight size={16} />
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="container hero-inner">
            <div className="hero-copy">
              <h1>
                把项目讲清楚，
                <br />
                让面试更从容。
              </h1>
              <p>
                AI 按岗位追问，复盘时可对照原话。
                <br />
                不提供标准答案，也不预测录用结果。
              </p>
              <div className="hero-actions">
                <Button asChild>
                  <Link href="/interview/setup">
                    开始模拟面试
                    <ArrowRight size={18} />
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href="/me/interviews">
                    <Play size={16} />
                    查看面试记录
                  </Link>
                </Button>
              </div>
            </div>
          </div>
          <div className="container hero-bottom">
            <span>
              <FileText size={18} />
              <b>项目经历考察</b>
            </span>
            <span>
              <MessageCircle size={18} />
              <b>技术问答</b>
            </span>
            <span>
              <RotateCcw size={18} />
              <b>面后复盘</b>
            </span>
          </div>
        </section>
        <section className="section container" id="directions">
          <div className="section-heading">
            <div>
              <h2>从目标岗位开始</h2>
            </div>
            <div className="filter-tabs" role="group" aria-label="筛选岗位">
              {[
                { id: 'all', title: '推荐方向' },
                ...JOB_CATEGORIES.filter((category) =>
                  ['backend-systems', 'ai-models', 'frontend-client'].includes(category.id),
                ).map((category) => ({ id: category.id, title: category.title })),
              ].map((j) => (
                <button
                  key={j.id}
                  aria-pressed={filter === j.id}
                  className={filter === j.id ? 'selected' : ''}
                  onClick={() => setFilter(j.id)}
                >
                  {j.title}
                </button>
              ))}
            </div>
          </div>
          <div className="job-grid">
            {JOBS.filter((j) =>
              filter === 'all'
                ? [
                    'web-frontend',
                    'agent-algorithm',
                    'ai-app-backend',
                    'data-analysis',
                    'backend-general',
                    'sdet',
                  ].includes(j.id)
                : j.category_id === filter,
            )
              .slice(0, 8)
              .map((j) => (
                <Link href={`/jobs/${j.id}`} className="job-card" key={j.id}>
                  <span className="job-card-icon">
                    <JobIcon category={j.category_id} />
                  </span>
                  <h3>{j.title}</h3>
                  <p>{j.subtitle}</p>
                  <div className="job-card-bottom">
                    <div className="tags">
                      {j.tags.slice(0, 2).map((t) => (
                        <span key={t}>{t}</span>
                      ))}
                    </div>
                    <ArrowRight size={18} />
                  </div>
                </Link>
              ))}
          </div>
          <div className="catalog-home-link">
            <Link href="/jobs" className="text-link">
              查看全部 {JOBS.length} 个岗位模板 <ArrowRight size={18} />
            </Link>
          </div>
        </section>
        <section className="feature-section" id="features">
          <div className="container feature-grid">
            <div className="feature-copy">
              <h2>
                知道哪里没讲清，
                <br />
                下次就能更具体。
              </h2>
              <p>自己练习时很难听出哪里说得笼统。打开逐题点评，找到对应的原话，再挑一道题重练。</p>
              <Link className="text-link" href="/me/interviews">
                查看我的面试记录
                <ArrowRight size={17} />
              </Link>
            </div>
            <div className="report-preview">
              <div className="preview-top">
                <span>
                  <span className="status-dot" />
                  面试复盘
                </span>
                <span className="badge badge-peach">示例报告</span>
              </div>
              <div className="preview-question">
                <span className="muted small">01 / 项目经历</span>
                <h3>请具体说明你在项目中负责的部分。</h3>
                <p>“我主要负责商品列表、搜索筛选和发布表单，后端接口由另一位同学负责。”</p>
              </div>
              <div className="preview-insight">
                <ClipboardCheck size={20} />
                <div>
                  <strong>个人职责讲得很明确</strong>
                  <p>下一次，可以再讲一个具体的技术取舍，以及你如何验证它。</p>
                </div>
              </div>
              <div className="preview-footer">
                <span>依据：第 1 题回答原文</span>
                <Link href="/me/interviews">
                  查看我的记录
                  <ChevronRight size={14} />
                </Link>
              </div>
            </div>
          </div>
        </section>
        <section className="section container process-section">
          <div className="section-heading">
            <div>
              <h2>选好方向，就可以开始</h2>
            </div>
          </div>
          <div className="steps">
            {[
              { n: '01', title: '配置一场面试', text: '选择岗位、类型和时长，按需添加项目经历。' },
              { n: '02', title: '认真回答与追问', text: '围绕自己的经历作答，练习临场组织内容。' },
              { n: '03', title: '复盘，再试一次', text: '回看回答依据，挑一道题进行针对性重练。' },
            ].map((s) => (
              <div className="step" key={s.n}>
                <span>{s.n}</span>
                <div>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
        <section className="container faq-section" id="faq">
          <div>
            <h2>你可能想知道</h2>
          </div>
          <div className="faq-list">
            {[
              {
                q: '没有实习经历，也可以练习吗？',
                a: '可以。课程项目、竞赛、科研和毕设都可以作为练习材料。重点是讲清自己的职责、行动与技术选择，不要求商业收益或上线规模。',
              },
              {
                q: '面试可以用哪些方式作答？',
                a: '可以选择语音或视频面试。准备时若无法使用麦克风或摄像头，选择「改用文字」即可继续。语音面试中也可以点「切回文字」打字作答。',
              },
              {
                q: '报告能代表我的面试水平吗？',
                a: 'AI 参考分未经专业校准，只反映本场有评分依据的回答。你可以对照原话，看看哪些地方讲清楚了、哪些还可以展开。',
              },
              {
                q: '练习记录会保存多久？',
                a: '退出登录后，回答和报告仍会保留。你可以在「个人中心」的「面试记录」中删除。',
              },
              {
                q: '回答里有手机号或身份证号怎么办？',
                a: '请用虚构信息练习。提交文字回答或语音转写时，系统会自动遮盖识别出的中国大陆手机号和 18 位身份证号的部分数字。原始语音和简历不在遮盖范围内，请勿提供真实号码。',
              },
            ].map((f) => (
              <details key={f.q}>
                <summary>
                  {f.q}
                  <ArrowDown size={16} />
                </summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>
        <section className="container bottom-cta">
          <div>
            <h2>下一次面试，从这次练习开始。</h2>
          </div>
          <Button asChild>
            <Link href="/interview/setup">
              开始模拟面试
              <ArrowRight size={18} />
            </Link>
          </Button>
        </section>
      </main>
      <Footer />
    </>
  );
}
