export interface PersonalSettings {
  display_name: string;
  bio: string;
  target_role: string;
  practice_minutes: number;
  city?: string;
  career_stage?: string;
  strengths?: string;
  learning_goals?: string;
  interaction_mode?: 'realtime_voice' | 'realtime_video';
  interviewer_style?: '标准' | '友好' | '深入追问';
  default_resume_id: string | null;
}
export interface PersonalMaterial {
  analysis?: import('./agent-workflow').MaterialAnalysisStatus;
  id: string;
  kind: 'resume' | 'experience';
  version: number;
  structure?: import('./resume-template').ResumeTemplate;
  title: string;
  text: string;
  confirmed: boolean;
  created_at: string;
}
