/**
 * Structured "AI video parameter" analysis (server + client).
 * Values are model estimates from sampled frames — not ground truth.
 */

export type AiVideoSceneAnalysis = {
  location: string;
  timeOfDay: string;
  environment: string[];
  visibleActivity: string;
  aiIndicators: string[];
};

export type AiVideoSubjectAnalysis = {
  characters: string;
  clothing: string;
  behavior: string;
  naturalnessIssues: string[];
};

export type AiVideoCameraAnalysis = {
  movement: string;
  framing: string;
  depthOfField: string;
  motionQuality: string;
  aiIndicators: string[];
};

export type AiVideoLightingAnalysis = {
  lightingType: string;
  mood: string;
  colorStyle: string;
  inconsistencies: string[];
};

export type AiVideoQualityAnalysis = {
  visualStyle: string;
  detailLevel: string;
  renderingQuality: string;
  duration: string;
  aspectRatio: string;
  fps: string;
  aiIndicators: string[];
};

export type AiVideoParameterAnalysis = {
  scene: AiVideoSceneAnalysis;
  subject: AiVideoSubjectAnalysis;
  camera: AiVideoCameraAnalysis;
  lighting: AiVideoLightingAnalysis;
  quality: AiVideoQualityAnalysis;
};

export function emptyAiVideoParameterAnalysis(): AiVideoParameterAnalysis {
  return {
    scene: {
      location: '',
      timeOfDay: '',
      environment: [],
      visibleActivity: '',
      aiIndicators: [],
    },
    subject: {
      characters: '',
      clothing: '',
      behavior: '',
      naturalnessIssues: [],
    },
    camera: {
      movement: '',
      framing: '',
      depthOfField: '',
      motionQuality: '',
      aiIndicators: [],
    },
    lighting: {
      lightingType: '',
      mood: '',
      colorStyle: '',
      inconsistencies: [],
    },
    quality: {
      visualStyle: '',
      detailLevel: '',
      renderingQuality: '',
      duration: '',
      aspectRatio: '',
      fps: '',
      aiIndicators: [],
    },
  };
}
