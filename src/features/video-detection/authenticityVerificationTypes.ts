/**
 * Authentic Video Verification — forensic-style cues that a clip resembles natural camera capture.
 * Probabilistic only; never proof of being "real" or "fake".
 */

export type AuthenticityVerdict =
  | 'authentic'
  | 'mostly_authentic'
  | 'suspicious'
  | 'likely_ai_generated'
  | 'inconclusive';

export type HybridForensicScoresUi = {
  temporalConsistency: number;
  facialStability: number;
  motionRealism: number;
  opticalForensics: number;
  objectStability: number;
  environmentalRealism: number;
  gptReasoningConfidence?: number;
  weightedSupport01: number;
};

export type MotionConsistencyAnalysis = {
  cameraShakeNatural: boolean;
  movementRealism: number;
  temporalConsistency: number;
  motionBlurNatural: boolean;
  morphingDetected: boolean;
  observations: string[];
};

export type FacialAuthenticityAnalysis = {
  facialGeometryStable: boolean;
  blinkingNatural: boolean;
  eyeDirectionConsistent: boolean;
  lipSyncNatural: boolean;
  facialWarpingDetected: boolean;
  observations: string[];
};

export type ObjectStabilityAnalysis = {
  geometryStable: boolean;
  backgroundStable: boolean;
  handConsistency: number;
  clothingPhysicsNatural: boolean;
  objectPersistenceStable: boolean;
  observations: string[];
};

export type LightingShadowsAnalysis = {
  lightingConsistent: boolean;
  shadowsPhysicallyCorrect: boolean;
  reflectionsStable: boolean;
  exposureTransitionsNatural: boolean;
  illuminationFlickerDetected: boolean;
  observations: string[];
};

export type OpticalCharacteristicsAnalysis = {
  depthOfFieldNatural: boolean;
  autofocusNatural: boolean;
  sensorNoisePresent: boolean;
  compressionLooksAuthentic: boolean;
  rollingShutterPresent: boolean;
  observations: string[];
};

export type TextureDetailAnalysis = {
  skinTextureStable: boolean;
  hairDetailStable: boolean;
  detailPreserved: boolean;
  oversmoothingDetected: boolean;
  edgeSharpnessNatural: boolean;
  observations: string[];
};

export type TemporalArtifactsAnalysis = {
  objectMorphingDetected: boolean;
  identityDriftDetected: boolean;
  geometryInconsistencyDetected: boolean;
  hallucinationDetected: boolean;
  temporalGhostingDetected: boolean;
  observations: string[];
};

export type EnvironmentalPhysicsAnalysis = {
  walkingPhysicsNatural: boolean;
  inertiaRealistic: boolean;
  crowdBehaviorNatural: boolean;
  movementTimingPlausible: boolean;
  observations: string[];
};

export type MetadataIndicatorsAnalysis = {
  metadataAvailable: boolean;
  suspiciousMetadata: boolean;
  editingSoftwareDetected: boolean;
  encoderLooksAuthentic: boolean;
  observations: string[];
};

export type AuthenticityAnalysisBundle = {
  motionConsistency: MotionConsistencyAnalysis;
  facialAnalysis: FacialAuthenticityAnalysis;
  objectStability: ObjectStabilityAnalysis;
  lightingAndShadows: LightingShadowsAnalysis;
  opticalCharacteristics: OpticalCharacteristicsAnalysis;
  textureAndDetail: TextureDetailAnalysis;
  temporalArtifacts: TemporalArtifactsAnalysis;
  environmentalPhysics: EnvironmentalPhysicsAnalysis;
  metadataIndicators: MetadataIndicatorsAnalysis;
};

export type AuthenticityFrameResult = {
  frameIndex: number;
  timestampMs: number;
  /** 0–1 how much this still supports a natural-camera narrative (conservative). */
  authenticitySupportScore: number;
  observations: string[];
};

export type AuthenticityTimelineMarker = {
  frameIndex: number;
  timestampMs: number;
  note: string;
  severity: 'info' | 'medium' | 'high';
};

export type AuthenticVideoVerificationResponse = {
  verdict: AuthenticityVerdict;
  confidence: number;
  summary: string;
  authenticityAnalysis: AuthenticityAnalysisBundle;
  positiveAuthenticitySignals: string[];
  riskFactors: string[];
  /** Same family as riskFactors; preferred label in hybrid UI. */
  suspiciousSignals?: string[];
  limitations: string[];
  frameResults: AuthenticityFrameResult[];
  timeline: AuthenticityTimelineMarker[];
  /** Weighted hybrid forensic breakdown (0–1 components). */
  forensicScores?: HybridForensicScoresUi;
  /** Short GPT reconciliation notes (server hybrid pass). */
  hybridGptNotes?: string[];
};

export function emptyMotionConsistency(): MotionConsistencyAnalysis {
  return {
    cameraShakeNatural: false,
    movementRealism: 0.5,
    temporalConsistency: 0.5,
    motionBlurNatural: false,
    morphingDetected: false,
    observations: [],
  };
}

export function emptyFacialAnalysis(): FacialAuthenticityAnalysis {
  return {
    facialGeometryStable: false,
    blinkingNatural: false,
    eyeDirectionConsistent: false,
    lipSyncNatural: false,
    facialWarpingDetected: false,
    observations: [],
  };
}

export function emptyObjectStability(): ObjectStabilityAnalysis {
  return {
    geometryStable: false,
    backgroundStable: false,
    handConsistency: 0.5,
    clothingPhysicsNatural: false,
    objectPersistenceStable: false,
    observations: [],
  };
}

export function emptyLightingShadows(): LightingShadowsAnalysis {
  return {
    lightingConsistent: false,
    shadowsPhysicallyCorrect: false,
    reflectionsStable: false,
    exposureTransitionsNatural: false,
    illuminationFlickerDetected: false,
    observations: [],
  };
}

export function emptyOpticalCharacteristics(): OpticalCharacteristicsAnalysis {
  return {
    depthOfFieldNatural: false,
    autofocusNatural: false,
    sensorNoisePresent: false,
    compressionLooksAuthentic: false,
    rollingShutterPresent: false,
    observations: [],
  };
}

export function emptyTextureDetail(): TextureDetailAnalysis {
  return {
    skinTextureStable: false,
    hairDetailStable: false,
    detailPreserved: false,
    oversmoothingDetected: false,
    edgeSharpnessNatural: false,
    observations: [],
  };
}

export function emptyTemporalArtifacts(): TemporalArtifactsAnalysis {
  return {
    objectMorphingDetected: false,
    identityDriftDetected: false,
    geometryInconsistencyDetected: false,
    hallucinationDetected: false,
    temporalGhostingDetected: false,
    observations: [],
  };
}

export function emptyEnvironmentalPhysics(): EnvironmentalPhysicsAnalysis {
  return {
    walkingPhysicsNatural: false,
    inertiaRealistic: false,
    crowdBehaviorNatural: false,
    movementTimingPlausible: false,
    observations: [],
  };
}

export function emptyMetadataIndicators(): MetadataIndicatorsAnalysis {
  return {
    metadataAvailable: false,
    suspiciousMetadata: false,
    editingSoftwareDetected: false,
    encoderLooksAuthentic: false,
    observations: [],
  };
}

export function emptyAuthenticityAnalysisBundle(): AuthenticityAnalysisBundle {
  return {
    motionConsistency: emptyMotionConsistency(),
    facialAnalysis: emptyFacialAnalysis(),
    objectStability: emptyObjectStability(),
    lightingAndShadows: emptyLightingShadows(),
    opticalCharacteristics: emptyOpticalCharacteristics(),
    textureAndDetail: emptyTextureDetail(),
    temporalArtifacts: emptyTemporalArtifacts(),
    environmentalPhysics: emptyEnvironmentalPhysics(),
    metadataIndicators: emptyMetadataIndicators(),
  };
}
