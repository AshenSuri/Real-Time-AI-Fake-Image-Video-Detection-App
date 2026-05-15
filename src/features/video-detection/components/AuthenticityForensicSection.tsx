/**
 * "Authenticity Forensic Analysis" — camera-like capture cues (probabilistic; not proof of being "real").
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import type { VideoDetectionAggregate } from '../types';
import type { AuthenticityAnalysisBundle, HybridForensicScoresUi } from '../authenticityVerificationTypes';
import { useTheme } from '../../../context/ThemeContext';
import { spacing, fontSize, fontWeight } from '../../../theme';

type Props = {
  aggregate: VideoDetectionAggregate;
};

function yn(v: boolean): string {
  return v ? 'Yes' : 'No';
}

function verdictLabel(verdict: string): string {
  switch (verdict) {
    case 'mostly_authentic':
      return 'Mostly consistent (camera-like)';
    case 'authentic':
      return 'Broadly consistent (camera-like)';
    case 'suspicious':
      return 'Suspicious (mixed cues)';
    case 'likely_ai_generated':
      return 'Likely AI-generated / synthetic (multi-signal)';
    case 'inconclusive':
    default:
      return 'Inconclusive';
  }
}

function ConfidenceMeter({ value01 }: { value01: number }) {
  const { theme } = useTheme();
  const { colors } = theme;
  const pct = Math.round(Math.min(100, Math.max(0, value01 * 100)));
  return (
    <View style={styles.meterTrack} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: pct }}>
      <View style={[styles.meterFill, { width: `${pct}%`, backgroundColor: colors.primary }]} />
    </View>
  );
}

function ForensicScoresPanel({ scores }: { scores: HybridForensicScoresUi }) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  const rows: { label: string; v: number; key: string }[] = [
    { label: 'Temporal consistency (25%)', v: scores.temporalConsistency, key: 't' },
    { label: 'Facial stability proxy (20%)', v: scores.facialStability, key: 'f' },
    { label: 'Motion realism (15%)', v: scores.motionRealism, key: 'm' },
    { label: 'Optical forensics (15%)', v: scores.opticalForensics, key: 'o' },
    { label: 'Object / edge stability (10%)', v: scores.objectStability, key: 'ob' },
    { label: 'Environmental / pair similarity (5%)', v: scores.environmentalRealism, key: 'e' },
  ];
  if (scores.gptReasoningConfidence != null) {
    rows.push({ label: 'GPT reasoning weight (10%)', v: scores.gptReasoningConfidence, key: 'g' });
  }
  return (
    <CategoryCard title="Weighted forensic support (hybrid)" borderColor={colors.border} bg={colors.surface}>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Combined weighted support:{' '}
        <Text style={{ color: colors.text }}>{(scores.weightedSupport01 * 100).toFixed(0)}%</Text> (internal composite, not proof)
      </Text>
      {rows.map((r) => (
        <View key={r.key} style={styles.scoreRow}>
          <Text style={[styles.scoreLabel, { color: colors.textTertiary, fontFamily: fontFamily.body }]}>{r.label}</Text>
          <View style={styles.meterTrack}>
            <View style={[styles.meterFill, { width: `${Math.round(r.v * 100)}%`, backgroundColor: colors.primaryMuted }]} />
          </View>
        </View>
      ))}
    </CategoryCard>
  );
}

function Bullets({
  title,
  items,
  color,
  fontFamily,
}: {
  title: string;
  items: string[];
  color: string;
  fontFamily: string;
}) {
  if (!items.length) return null;
  return (
    <View style={styles.block}>
      <Text style={[styles.subTitle, { color, fontFamily }]}>{title}</Text>
      {items.slice(0, 16).map((t, i) => (
        <Text key={i} style={[styles.bulletLine, { color, fontFamily }]}>
          • {t}
        </Text>
      ))}
    </View>
  );
}

function CategoryCard({
  title,
  children,
  borderColor,
  bg,
}: {
  title: string;
  children: React.ReactNode;
  borderColor: string;
  bg: string;
}) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  return (
    <View style={[styles.catCard, { borderColor, backgroundColor: bg }]}>
      <Text style={[styles.catTitle, { color: colors.text, fontFamily: fontFamily.headingBold }]}>{title}</Text>
      {children}
    </View>
  );
}

function MotionBlock({ m }: { m: AuthenticityAnalysisBundle['motionConsistency'] }) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  return (
    <>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Camera shake natural: <Text style={{ color: colors.text }}>{yn(m.cameraShakeNatural)}</Text>
      </Text>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Motion blur natural: <Text style={{ color: colors.text }}>{yn(m.motionBlurNatural)}</Text>
      </Text>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Morphing detected: <Text style={{ color: m.morphingDetected ? colors.warning : colors.text }}>{yn(m.morphingDetected)}</Text>
      </Text>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Movement realism: <Text style={{ color: colors.text }}>{(m.movementRealism * 100).toFixed(0)}%</Text>
      </Text>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Temporal consistency: <Text style={{ color: colors.text }}>{(m.temporalConsistency * 100).toFixed(0)}%</Text>
      </Text>
      <Bullets title="Observations" items={m.observations} color={colors.textTertiary} fontFamily={fontFamily.body} />
    </>
  );
}

function FacialBlock({ f }: { f: AuthenticityAnalysisBundle['facialAnalysis'] }) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  return (
    <>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Geometry stable / blink / eyes / lipsync:{' '}
        <Text style={{ color: colors.text }}>
          {yn(f.facialGeometryStable)} / {yn(f.blinkingNatural)} / {yn(f.eyeDirectionConsistent)} / {yn(f.lipSyncNatural)}
        </Text>
      </Text>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Facial warping: <Text style={{ color: f.facialWarpingDetected ? colors.warning : colors.text }}>{yn(f.facialWarpingDetected)}</Text>
      </Text>
      <Bullets title="Observations" items={f.observations} color={colors.textTertiary} fontFamily={fontFamily.body} />
    </>
  );
}

function ObjectBlock({ o }: { o: AuthenticityAnalysisBundle['objectStability'] }) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  return (
    <>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Geometry / background / clothing / persistence:{' '}
        <Text style={{ color: colors.text }}>
          {yn(o.geometryStable)} / {yn(o.backgroundStable)} / {yn(o.clothingPhysicsNatural)} / {yn(o.objectPersistenceStable)}
        </Text>
      </Text>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Hand consistency: <Text style={{ color: colors.text }}>{(o.handConsistency * 100).toFixed(0)}%</Text>
      </Text>
      <Bullets title="Observations" items={o.observations} color={colors.textTertiary} fontFamily={fontFamily.body} />
    </>
  );
}

function LightingBlock({ l }: { l: AuthenticityAnalysisBundle['lightingAndShadows'] }) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  return (
    <>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Lighting / shadows / reflections / exposure:{' '}
        <Text style={{ color: colors.text }}>
          {yn(l.lightingConsistent)} / {yn(l.shadowsPhysicallyCorrect)} / {yn(l.reflectionsStable)} / {yn(l.exposureTransitionsNatural)}
        </Text>
      </Text>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Illumination flicker: <Text style={{ color: l.illuminationFlickerDetected ? colors.warning : colors.text }}>{yn(l.illuminationFlickerDetected)}</Text>
      </Text>
      <Bullets title="Observations" items={l.observations} color={colors.textTertiary} fontFamily={fontFamily.body} />
    </>
  );
}

function OpticalBlock({ o }: { o: AuthenticityAnalysisBundle['opticalCharacteristics'] }) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  return (
    <>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        DoF / autofocus / noise / compression / rolling shutter:{' '}
        <Text style={{ color: colors.text }}>
          {yn(o.depthOfFieldNatural)} / {yn(o.autofocusNatural)} / {yn(o.sensorNoisePresent)} / {yn(o.compressionLooksAuthentic)} /{' '}
          {yn(o.rollingShutterPresent)}
        </Text>
      </Text>
      <Bullets title="Observations" items={o.observations} color={colors.textTertiary} fontFamily={fontFamily.body} />
    </>
  );
}

function TextureBlock({ t }: { t: AuthenticityAnalysisBundle['textureAndDetail'] }) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  return (
    <>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Skin / hair / detail / edges:{' '}
        <Text style={{ color: colors.text }}>
          {yn(t.skinTextureStable)} / {yn(t.hairDetailStable)} / {yn(t.detailPreserved)} / {yn(t.edgeSharpnessNatural)}
        </Text>
      </Text>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Over-smoothing: <Text style={{ color: t.oversmoothingDetected ? colors.warning : colors.text }}>{yn(t.oversmoothingDetected)}</Text>
      </Text>
      <Bullets title="Observations" items={t.observations} color={colors.textTertiary} fontFamily={fontFamily.body} />
    </>
  );
}

function TemporalBlock({ t }: { t: AuthenticityAnalysisBundle['temporalArtifacts'] }) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  const anyBad =
    t.objectMorphingDetected ||
    t.identityDriftDetected ||
    t.geometryInconsistencyDetected ||
    t.hallucinationDetected ||
    t.temporalGhostingDetected;
  return (
    <>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Morphing / identity drift / geometry / hallucination / ghosting:{' '}
        <Text style={{ color: anyBad ? colors.warning : colors.text }}>
          {yn(t.objectMorphingDetected)} / {yn(t.identityDriftDetected)} / {yn(t.geometryInconsistencyDetected)} / {yn(t.hallucinationDetected)} /{' '}
          {yn(t.temporalGhostingDetected)}
        </Text>
      </Text>
      <Bullets title="Observations" items={t.observations} color={colors.textTertiary} fontFamily={fontFamily.body} />
    </>
  );
}

function EnvBlock({ e }: { e: AuthenticityAnalysisBundle['environmentalPhysics'] }) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  return (
    <>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Walking / inertia / crowd / timing:{' '}
        <Text style={{ color: colors.text }}>
          {yn(e.walkingPhysicsNatural)} / {yn(e.inertiaRealistic)} / {yn(e.crowdBehaviorNatural)} / {yn(e.movementTimingPlausible)}
        </Text>
      </Text>
      <Bullets title="Observations" items={e.observations} color={colors.textTertiary} fontFamily={fontFamily.body} />
    </>
  );
}

function MetaBlock({ m }: { m: AuthenticityAnalysisBundle['metadataIndicators'] }) {
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  return (
    <>
      <Text style={[styles.kv, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Metadata available / suspicious / editing software / encoder plausible:{' '}
        <Text style={{ color: colors.text }}>
          {yn(m.metadataAvailable)} / {yn(m.suspiciousMetadata)} / {yn(m.editingSoftwareDetected)} / {yn(m.encoderLooksAuthentic)}
        </Text>
      </Text>
      <Bullets title="Observations" items={m.observations} color={colors.textTertiary} fontFamily={fontFamily.body} />
    </>
  );
}

export function AuthenticityForensicSection({ aggregate }: Props) {
  const av = aggregate.authenticVideoVerification;
  if (!av) return null;

  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  const a = av.authenticityAnalysis;
  const confPct = `${Math.round(Math.min(100, Math.max(0, av.confidence * 100)))}%`;

  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text style={[styles.title, { color: colors.text, fontFamily: fontFamily.headingBold }]}>
        Authenticity forensic analysis
      </Text>
      <Text style={[styles.disclaimer, { color: colors.textTertiary, fontFamily: fontFamily.body }]}>
        This pass estimates whether sampled frames resemble ordinary camera capture (motion, optics, lighting, texture).
        It does not certify that media is authentic, genuine, or free of manipulation — uncertainty always applies. Results
        are probabilistic and may not be fully accurate.
      </Text>

      <Text style={[styles.verdictLine, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
        Verdict: {verdictLabel(av.verdict)} · confidence {confPct}
      </Text>
      <Text style={[styles.kv, { color: colors.textTertiary, fontFamily: fontFamily.body, marginBottom: spacing.xs }]}>
        Confidence meter (calibrated score — not legal or forensic certainty)
      </Text>
      <ConfidenceMeter value01={av.confidence} />
      {av.summary ? (
        <Text style={[styles.summary, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>{av.summary}</Text>
      ) : null}

      {av.forensicScores ? <ForensicScoresPanel scores={av.forensicScores} /> : null}

      <CategoryCard title="Motion consistency" borderColor={colors.border} bg={colors.surface}>
        <MotionBlock m={a.motionConsistency} />
      </CategoryCard>
      <CategoryCard title="Facial analysis" borderColor={colors.border} bg={colors.surface}>
        <FacialBlock f={a.facialAnalysis} />
      </CategoryCard>
      <CategoryCard title="Object stability" borderColor={colors.border} bg={colors.surface}>
        <ObjectBlock o={a.objectStability} />
      </CategoryCard>
      <CategoryCard title="Lighting and shadows" borderColor={colors.border} bg={colors.surface}>
        <LightingBlock l={a.lightingAndShadows} />
      </CategoryCard>
      <CategoryCard title="Optical characteristics" borderColor={colors.border} bg={colors.surface}>
        <OpticalBlock o={a.opticalCharacteristics} />
      </CategoryCard>
      <CategoryCard title="Texture and detail" borderColor={colors.border} bg={colors.surface}>
        <TextureBlock t={a.textureAndDetail} />
      </CategoryCard>
      <CategoryCard title="Temporal artifacts" borderColor={colors.border} bg={colors.surface}>
        <TemporalBlock t={a.temporalArtifacts} />
      </CategoryCard>
      <CategoryCard title="Environmental physics" borderColor={colors.border} bg={colors.surface}>
        <EnvBlock e={a.environmentalPhysics} />
      </CategoryCard>
      <CategoryCard title="Metadata indicators" borderColor={colors.border} bg={colors.surface}>
        <MetaBlock m={a.metadataIndicators} />
      </CategoryCard>

      <Bullets
        title="Positive authenticity signals"
        items={av.positiveAuthenticitySignals}
        color={colors.textSecondary}
        fontFamily={fontFamily.body}
      />
      <Bullets
        title="Suspicious indicators"
        items={av.suspiciousSignals?.length ? av.suspiciousSignals : av.riskFactors}
        color={colors.warning}
        fontFamily={fontFamily.body}
      />
      {av.hybridGptNotes?.length ? (
        <Bullets title="GPT reconciliation notes" items={av.hybridGptNotes} color={colors.textSecondary} fontFamily={fontFamily.body} />
      ) : null}
      <Bullets title="Limitations" items={av.limitations} color={colors.textTertiary} fontFamily={fontFamily.body} />

      {av.frameResults.length ? (
        <View style={styles.block}>
          <Text style={[styles.subTitle, { color: colors.text, fontFamily: fontFamily.headingBold }]}>
            Analyzed frame timeline
          </Text>
          {av.frameResults.map((fr, i) => (
            <Text key={i} style={[styles.bulletLine, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
              #{fr.frameIndex} @ {(fr.timestampMs / 1000).toFixed(1)}s · support {(fr.authenticitySupportScore * 100).toFixed(0)}%
              {fr.observations.length ? ` — ${fr.observations.slice(0, 2).join('; ')}` : ''}
            </Text>
          ))}
        </View>
      ) : null}

      {av.timeline.length ? (
        <View style={styles.block}>
          <Text style={[styles.subTitle, { color: colors.text, fontFamily: fontFamily.headingBold }]}>Lower-support samples</Text>
          {av.timeline.map((m, i) => (
            <Text key={i} style={[styles.bulletLine, { color: colors.textTertiary, fontFamily: fontFamily.body }]}>
              {(m.timestampMs / 1000).toFixed(1)}s ({m.severity}) — {m.note}
            </Text>
          ))}
        </View>
      ) : null}

      <View style={[styles.notice, { borderColor: colors.border }]}>
        <Text style={[styles.noticeText, { color: colors.textSecondary, fontFamily: fontFamily.body }]}>
          Uncertainty: sparse stills, compression, and filters can mimic both synthetic and authentic camera defects. Use
          confidence as a guide, not a guarantee.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 14,
    padding: spacing.lg,
    marginTop: spacing.lg,
  },
  title: { fontSize: fontSize.md, fontWeight: fontWeight.bold, marginBottom: spacing.sm },
  disclaimer: { fontSize: fontSize.sm, lineHeight: 20, marginBottom: spacing.md },
  verdictLine: { fontSize: fontSize.sm, marginBottom: spacing.xs, fontWeight: fontWeight.semibold },
  summary: { fontSize: fontSize.sm, lineHeight: 20, marginBottom: spacing.md },
  catCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  catTitle: { fontSize: fontSize.sm, fontWeight: fontWeight.bold, marginBottom: spacing.sm },
  kv: { fontSize: fontSize.sm, lineHeight: 20, marginTop: spacing.xs },
  block: { marginTop: spacing.md },
  subTitle: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold, marginBottom: spacing.xs },
  bulletLine: { fontSize: fontSize.sm, lineHeight: 20, marginTop: 2 },
  notice: {
    marginTop: spacing.lg,
    padding: spacing.md,
    borderRadius: 10,
    borderWidth: 1,
    backgroundColor: 'rgba(255,255,255,0.03)',
  },
  noticeText: { fontSize: fontSize.sm, lineHeight: 20 },
  meterTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(128,128,128,0.22)',
    overflow: 'hidden',
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  meterFill: { height: 8, borderRadius: 4 },
  scoreRow: { marginTop: spacing.sm },
  scoreLabel: { fontSize: fontSize.xs, marginBottom: 4 },
});
