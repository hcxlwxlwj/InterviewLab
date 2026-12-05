import type { ContentSource, JobTemplate, PageResult } from '@interviewlab/core';
import { apiRequest } from './http';
export type JobCategorySummary = {
  id: string;
  title: string;
  count: number;
  samples: { id: string; slug: string; title: string }[];
};
export const jobsApi = {
  categories: (signal?: AbortSignal) =>
    apiRequest<PageResult<JobCategorySummary>>('/job-categories', { signal }),
  list: (query: string, signal?: AbortSignal) =>
    apiRequest<PageResult<JobTemplate>>(`/job-templates?${query}`, { signal }),
  read: (id: string, signal?: AbortSignal) =>
    apiRequest<JobTemplate & { sources: ContentSource[] }>(
      `/job-templates/${encodeURIComponent(id)}`,
      { signal },
    ),
};
