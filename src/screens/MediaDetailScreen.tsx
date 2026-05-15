/**
 * MediaDetailScreen: dashboard detection activity — summary, search, and record list with keyword highlight.
 */

import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Image, TextInput } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { Header } from '../components/Header';
import { Card } from '../components/Card';
import { FullScreenImageViewer } from '../components/FullScreenImageViewer';
import { useTheme } from '../context/ThemeContext';
import { useAppStore } from '../context/AppStoreContext';
import { spacing, fontSize, fontWeight } from '../theme';
import type { MainStackParamList, RecordDetailParam } from '../navigation/MainStack';
import type { DetectionResult } from '../store/detectionStore';
import { coerceUncertainToBinary, detectionResultDisplayLabel } from '../detection/classificationUtils';

type MediaDetailRouteProp = RouteProp<MainStackParamList, 'MediaDetail'>;

const SOURCE_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  Dashboard: 'pulse-outline',
};

export type MediaRecordItem = {
  id: string;
  title: string;
  summary: string;
  date: string;
  time: string;
  result: DetectionResult;
  type: 'image' | 'video';
  imageUrl: string;
  confidence?: number;
};

function useMediaRecords(source: string): { records: MediaRecordItem[]; detectionCount: number; successRatePct: number } {
  const { detection } = useAppStore();
  const forSource = detection.recentResults.filter((r) => r.source === source);
  const successRatePct = forSource.length > 0
    ? Math.round((forSource.filter((r) => r.result === 'authentic').length / forSource.length) * 100)
    : 0;

  const records = useMemo((): MediaRecordItem[] => {
    return forSource.map((r, i) => {
      const tsMs = /^\d+$/.test(r.id) ? Number(r.id) : Date.now();
      const at = new Date(tsMs);
      return {
        id: r.id,
        title: `${source} detection #${forSource.length - i}`,
        summary: `${detectionResultDisplayLabel(r.result)} · ${Math.round(r.confidence)}% confidence.`,
        date: at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
        time: at.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
        result: r.result,
        type: 'image',
        imageUrl: '',
        confidence: Math.round(r.confidence),
      };
    });
  }, [source, forSource]);

  return { records, detectionCount: forSource.length, successRatePct };
}

/** Renders text with matching keyword highlighted. Split by regex gives [text, match, text, match, ...]. */
function HighlightedText({
  text,
  keyword,
  style,
  highlightStyle,
  numberOfLines,
}: {
  text: string;
  keyword: string;
  style: object;
  highlightStyle: object;
  numberOfLines?: number;
}) {
  if (!keyword.trim()) {
    return <Text style={style} numberOfLines={numberOfLines}>{text}</Text>;
  }
  const k = keyword.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${k})`, 'gi');
  const parts = text.split(regex);
  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <Text key={i} style={[style, highlightStyle]}>{part}</Text>
        ) : (
          <Text key={i} style={style}>{part}</Text>
        )
      )}
    </Text>
  );
}

function RecordCard({
  item,
  searchKeyword,
  colors,
  fontFamily,
  fontSize,
  fontWeight,
  onPress,
  onImagePress,
}: {
  item: MediaRecordItem;
  searchKeyword: string;
  colors: Record<string, string>;
  fontFamily: Record<string, string>;
  fontSize: Record<string, number>;
  fontWeight: Record<string, string>;
  onPress?: () => void;
  onImagePress?: (uri: string) => void;
}) {
  const [imageError, setImageError] = useState(false);
  const hasImage = Boolean(item.imageUrl?.trim());
  const rb = coerceUncertainToBinary(item.result);
  const resultColor = rb === 'authentic' ? colors.success : colors.error;
  const titleStyle = { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.base, fontWeight: fontWeight.semibold };
  const summaryStyle = { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm };
  const highlightStyle = { backgroundColor: 'rgba(255,255,255,0.4)' };
  return (
    <Card variant="outlined" padding="base" style={styles.recordCard}>
      <Pressable
        onPress={() => hasImage && !imageError && onImagePress?.(item.imageUrl)}
        style={({ pressed }) => [styles.recordImageWrap, pressed && { opacity: 0.9 }]}
      >
        {hasImage && !imageError ? (
          <Image
            source={{ uri: item.imageUrl }}
            style={styles.recordImage}
            resizeMode="cover"
            onError={() => setImageError(true)}
          />
        ) : (
          <View style={[styles.recordImagePlaceholder, { backgroundColor: colors.border + '40' }]}>
            <Ionicons name={item.type === 'video' ? 'videocam' : 'image'} size={40} color={colors.textSecondary} />
          </View>
        )}
        {item.type === 'video' && (
          <View style={[styles.videoBadge, { backgroundColor: colors.overlay }]}>
            <Ionicons name="play" size={16} color="#fff" />
          </View>
        )}
      </Pressable>
      <Pressable onPress={onPress} style={({ pressed }) => [styles.recordBodyRow, pressed && { opacity: 0.9 }]}>
        <View style={styles.recordBody}>
          <HighlightedText
            text={item.title}
            keyword={searchKeyword}
            style={titleStyle}
            highlightStyle={highlightStyle}
            numberOfLines={1}
          />
          <View style={styles.recordMeta}>
            <Text style={[styles.recordDate, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.xs }]}>
              {item.date} · {item.time}
            </Text>
            <View style={[styles.recordPill, { backgroundColor: resultColor + '20' }]}>
              <Text style={[styles.recordPillText, { color: resultColor, fontFamily: fontFamily.body, fontSize: fontSize.xs }]}>
                {detectionResultDisplayLabel(item.result)}
              </Text>
            </View>
          </View>
          <HighlightedText
            text={item.summary}
            keyword={searchKeyword}
            style={summaryStyle}
            highlightStyle={highlightStyle}
            numberOfLines={2}
          />
        </View>
        <Ionicons name="chevron-forward" size={20} color={colors.textTertiary} />
      </Pressable>
    </Card>
  );
}

function toRecordDetailParam(item: MediaRecordItem): RecordDetailParam {
  return {
    id: item.id,
    title: item.title,
    summary: item.summary,
    date: item.date,
    time: item.time,
    result: item.result,
    type: item.type,
    imageUrl: item.imageUrl || '',
    ...(typeof item.confidence === 'number' ? { confidence: item.confidence } : {}),
  };
}

export function MediaDetailScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList, 'MediaDetail'>>();
  const route = useRoute<MediaDetailRouteProp>();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  const source = route.params?.source ?? 'Dashboard';
  const { records, detectionCount, successRatePct } = useMediaRecords(source);
  const icon = SOURCE_ICON[source] ?? 'globe-outline';
  const [fullScreenImageUri, setFullScreenImageUri] = React.useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return records;
    return records.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q) ||
        r.date.toLowerCase().includes(q) ||
        r.time.toLowerCase().includes(q)
    );
  }, [records, searchQuery]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header
        title={source}
        showBack
        onBack={() => navigation.goBack()}
      />
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + spacing.xxl }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.summaryCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={styles.summaryHeader}>
            <View style={[styles.summaryIconWrap, { backgroundColor: colors.primary + '18' }]}>
              <Ionicons name={icon} size={24} color={colors.primary} />
            </View>
            <Text style={[styles.summaryTitle, { color: colors.text, fontFamily: fontFamily.body, fontSize: fontSize.lg, fontWeight: fontWeight.bold }]}>
              {source} overview
            </Text>
          </View>
          <View style={styles.statsGrid}>
            <View style={[styles.statItem, { backgroundColor: colors.background }]}>
              <Text style={[styles.statValue, { color: colors.primary, fontFamily: fontFamily.body, fontSize: fontSize.xl, fontWeight: fontWeight.bold }]}>
                {detectionCount}
              </Text>
              <Text style={[styles.statLabel, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.xs }]}>Detections</Text>
            </View>
            <View style={[styles.statItem, { backgroundColor: colors.success + '18' }]}>
              <Text style={[styles.statValue, { color: colors.success, fontFamily: fontFamily.body, fontSize: fontSize.xl, fontWeight: fontWeight.bold }]}>
                {successRatePct}%
              </Text>
              <Text style={[styles.statLabel, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.xs }]}>Authentic rate</Text>
            </View>
          </View>
        </View>

        <View style={[styles.searchWrap, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Ionicons name="search" size={20} color={colors.textTertiary} style={styles.searchIcon} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search in title, summary, date..."
            placeholderTextColor={colors.textTertiary}
            style={[styles.searchInput, { color: colors.text, fontFamily: fontFamily.body }]}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {searchQuery.length > 0 && (
            <Pressable onPress={() => setSearchQuery('')} hitSlop={8} style={styles.searchClear}>
              <Ionicons name="close-circle" size={20} color={colors.textTertiary} />
            </Pressable>
          )}
        </View>

        <Text style={[styles.sectionTitle, { color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm, fontWeight: fontWeight.medium }]}>
          {records.length === 0
            ? 'No records'
            : filteredRecords.length === records.length
              ? 'All records'
              : `${filteredRecords.length} of ${records.length} records`}
        </Text>
        {records.length === 0 ? (
          <Text style={{ color: colors.textSecondary, fontFamily: fontFamily.body, fontSize: fontSize.sm }}>
            Run detection from the dashboard to populate activity for this source.
          </Text>
        ) : null}
        {filteredRecords.map((item) => (
          <RecordCard
            key={item.id}
            item={item}
            searchKeyword={searchQuery.trim()}
            colors={colors}
            fontFamily={fontFamily}
            fontSize={fontSize}
            fontWeight={fontWeight}
            onPress={() => navigation.navigate('RecordDetail', { record: toRecordDetailParam(item) })}
            onImagePress={(uri) => setFullScreenImageUri(uri)}
          />
        ))}
      </ScrollView>

      <FullScreenImageViewer
        visible={fullScreenImageUri !== null}
        imageUri={fullScreenImageUri}
        onClose={() => setFullScreenImageUri(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { paddingHorizontal: spacing.base },
  summaryCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: spacing.base,
    marginBottom: spacing.md,
  },
  summaryHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md },
  summaryIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.sm,
  },
  summaryTitle: {},
  statsGrid: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  statItem: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    alignItems: 'center',
  },
  statValue: {},
  statLabel: { marginTop: 2 },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.lg,
    minHeight: 48,
  },
  searchIcon: { marginRight: spacing.sm },
  searchInput: {
    flex: 1,
    fontSize: fontSize.base,
    paddingVertical: spacing.sm,
  },
  searchClear: { marginLeft: spacing.xs },
  sectionTitle: { marginBottom: spacing.sm, paddingHorizontal: 2 },
  recordCard: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  recordImageWrap: {
    width: 72,
    height: 72,
    borderRadius: 12,
    marginRight: spacing.md,
    overflow: 'hidden',
    position: 'relative',
  },
  recordImage: {
    width: '100%',
    height: '100%',
  },
  recordImagePlaceholder: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoBadge: {
    position: 'absolute',
    bottom: 4,
    right: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordBodyRow: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  recordBody: { flex: 1 },
  recordTitle: {},
  recordMeta: { flexDirection: 'row', alignItems: 'center', marginTop: 4, gap: spacing.sm },
  recordDate: {},
  recordPill: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: 6 },
  recordPillText: {},
  recordSummary: { marginTop: 4, lineHeight: 18 },
});
