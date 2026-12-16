import { configForNewInterview } from '@interviewlab/core';
import type {
  InterviewConfig,
  JobTemplate,
  PersonalMaterial,
  PersonalSettings,
} from '@interviewlab/core';

export function applyInterviewDefaults(
  configuration: InterviewConfig,
  settings: PersonalSettings,
  materials: PersonalMaterial[],
  preserved: ReadonlySet<keyof InterviewConfig>,
): InterviewConfig {
  const resume = materials.find(
    (material) =>
      material.id === settings.default_resume_id &&
      material.kind === 'resume' &&
      material.confirmed,
  );
  return {
    ...configuration,
    ...(!preserved.has('interviewer_style') && settings.interviewer_style
      ? { interviewer_style: settings.interviewer_style }
      : {}),
    ...(!preserved.has('resume_ref') && resume
      ? { resume_ref: { id: resume.id, version: resume.version } }
      : {}),
  };
}

/** Keep the current stage when supported; otherwise use the selected template's stage. */
export function selectInterviewJob(
  configuration: InterviewConfig,
  job: JobTemplate,
): InterviewConfig {
  return {
    ...configuration,
    job: job.id,
    career_stage: job.stages.includes(configuration.career_stage)
      ? configuration.career_stage
      : job.stages[0],
    interview_type: 'technical_qa',
  };
}

export function initialInterviewConfiguration(
  job: JobTemplate,
  restored: InterviewConfig | null,
): InterviewConfig {
  const previous = restored && configForNewInterview(restored);
  if (previous?.job === job.id)
    return {
      ...previous,
      career_stage: job.stages.includes(previous.career_stage)
        ? previous.career_stage
        : job.stages[0],
    };
  return selectInterviewJob(
    previous ?? {
      job: job.id,
      career_stage: 'internship',
      interview_type: 'technical_qa',
      difficulty: '基础',
      duration_minutes: 10,
      interviewer_style: '标准',
      interaction_mode: 'realtime_voice',
    },
    job,
  );
}

export function resetInterviewConfiguration(
  job: JobTemplate,
  settings: PersonalSettings | null,
  materials: PersonalMaterial[],
): InterviewConfig {
  const fresh = initialInterviewConfiguration(job, null);
  return settings ? applyInterviewDefaults(fresh, settings, materials, new Set()) : fresh;
}

export function interviewSetupPath(jobId?: string): string {
  return jobId ? `/interview/setup?job=${encodeURIComponent(jobId)}` : '/interview/setup';
}
