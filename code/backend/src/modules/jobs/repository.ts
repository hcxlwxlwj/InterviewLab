import type { JobSearchQuery, JobTemplate, ContentSource } from '@interviewlab/core';
import { CONTENT_SOURCES, JOB_CATEGORIES, JOB_CLASSES, JOBS, getJob, searchJobs } from '../../content';
export interface CatalogRepository {
  categories(): {
    id: string;
    title: string;
    count: number;
    samples: { id: string; slug: string; title: string }[];
  }[];
  jobClasses(): (typeof JOB_CLASSES)[number][];
  search(query: JobSearchQuery): JobTemplate[];
  get(id: string): JobTemplate | undefined;
  sources(refs: string[]): ContentSource[];
}
/** Evenly spaced samples so a direction card shows breadth, not neighbors. */
function categorySamples(jobs: JobTemplate[]) {
  const step = jobs.length > 3 ? Math.floor(jobs.length / 3) : 1;
  return jobs
    .filter((_, index) => index % step === 0)
    .slice(0, 3)
    .map(({ id, slug, title }) => ({ id, slug, title }));
}
/** Published public content only; no synthetic user fixtures. */
export const publicCatalogRepository: CatalogRepository = {
  categories: () =>
    JOB_CATEGORIES.map((category) => {
      const jobs = JOBS.filter((job) => job.category_id === category.id);
      return {
        ...category,
        count: jobs.length,
        samples: categorySamples(jobs),
      };
    }),
  jobClasses: () => JOB_CLASSES,
  search: searchJobs,
  get: getJob,
  sources: (refs) => CONTENT_SOURCES.filter((source) => refs.includes(source.id)),
};
