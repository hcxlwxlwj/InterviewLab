'use client';
import type { DeliveryFeedback, Interview } from '@interviewlab/core';
import { Camera } from 'lucide-react';

export function DeliveryFeedbackPanel({
  feedback,
}: {
  feedback?: DeliveryFeedback;
  interview: Interview;
}) {
  const recommendations =
    feedback?.recommendations.filter((item) => item.category === 'video') ?? [];
  if (!recommendations.length) return null;
  return (
    <section className="panel report-delivery" aria-label="视频观察">
      <div className="report-delivery-heading">
        <span className="report-delivery-icon" aria-hidden="true">
          <Camera size={18} />
        </span>
        <h2>视频观察</h2>
      </div>
      <ol className="report-delivery-list">
        {recommendations.map((item, index) => (
          <li className="report-delivery-item" key={item.id}>
            <span className="report-delivery-number" aria-hidden="true">
              {index + 1}
            </span>
            <span>{item.title}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
