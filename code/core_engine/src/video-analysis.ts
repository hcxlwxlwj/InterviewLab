/** Screenshot observations support personal practice and remain separate from answer scoring. */
export interface VideoFrameObservation {
  quality: 'usable' | 'dark' | 'blurry' | 'no_face' | 'multiple_faces' | 'obstructed';
  head_direction: 'toward_camera' | 'down' | 'side' | 'uncertain';
  framing: 'centered' | 'off_center' | 'too_close' | 'too_far' | 'uncertain';
}
export interface VideoFrameInput {
  sample_id: string;
  turn_id: string;
  captured_at: string;
  consent: true;
  image_base64: string;
}
export interface VideoFrameAnalysis {
  sample_id: string;
  turn_id: string;
  captured_at: string;
  status: 'pending' | 'succeeded' | 'failed';
  observation: VideoFrameObservation | null;
  error_code: string | null;
}
export interface VideoAnalysisReport {
  interview_id: string;
  available: boolean;
  finalized: boolean;
  samples: VideoFrameAnalysis[];
  coverage: { total: number; succeeded: number; failed: number; pending: number; usable: number };
  findings: { code: string; sample_ids: string[]; suggestion: string }[];
}
