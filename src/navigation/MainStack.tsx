/**
 * MainStack: tab bar (Dashboard, Settings) + DetectionDetails pushed on top.
 */

import React from 'react';
import type { NavigatorScreenParams } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTheme } from '../context/ThemeContext';
import { DetectionDetailsScreen } from '../features/detection';
import { ProfileScreen } from '../screens/ProfileScreen';
import { EditPersonalDetailsScreen } from '../screens/EditPersonalDetailsScreen';
import { ChangePasswordScreen } from '../screens/ChangePasswordScreen';
import { ForgotPasswordScreen } from '../screens/ForgotPasswordScreen';
import { DeleteAccountScreen } from '../screens/DeleteAccountScreen';
import { MediaDetailScreen } from '../screens/MediaDetailScreen';
import { RecordDetailScreen } from '../screens/RecordDetailScreen';
import { AddContentScreen } from '../screens/AddContentScreen';
import { VideoDetectionScreen } from '../features/video-detection/VideoDetectionScreen';
import { MainTabs, type MainTabsParamList } from './MainTabs';
import type { DetectionSource } from '../store/detectionStore';

export type RecordDetailParam = {
  id: string;
  title: string;
  summary: string;
  date: string;
  time: string;
  result: 'authentic' | 'ai_generated' | 'uncertain';
  type: 'image' | 'video';
  imageUrl: string;
  /** Whole-number percent 0–100 for the predicted class (when known). */
  confidence?: number;
  /** Server-generated explanation when classification used the cloud API. */
  explanation?: string;
  /** Short model summary when structured fields exist. */
  aiSummary?: string;
  /** Bullet reasons from vision model (may be empty for old rows). */
  reasoning?: string[];
  /** Named artifact cues when model returned them. */
  detectedArtifacts?: string[];
  /** Short user-facing recommendation from the vision pipeline. */
  recommendation?: string;
  /** Human display label for the pipeline result (Authentic / AI Generated / Uncertain). */
  displayLabel?: string;
  /** Inference path (cloud / local TFLite / simulation). */
  detectionSource?: DetectionSource;
  /** Video: number of frames sampled for aggregation; images use 1. */
  frameCount?: number;
  /** Wall-clock pipeline duration in seconds for video checks (SQLite processing_time). */
  processingTimeSeconds?: number;
};

export type MainStackParamList = {
  MainTabs: NavigatorScreenParams<MainTabsParamList>;
  Profile: undefined;
  EditPersonalDetails: undefined;
  ChangePassword: undefined;
  ForgotPassword: undefined;
  DeleteAccount: undefined;
  DetectionDetails: undefined;
  MediaDetail: { source: string };
  RecordDetail: { record: RecordDetailParam } | { factCheckId: string };
  AddContent: undefined;
  VideoDetection: undefined;
};

const Stack = createNativeStackNavigator<MainStackParamList>();

export function MainStack() {
  const { theme } = useTheme();
  const { colors } = theme;

  return (
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
        animation: 'slide_from_right',
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Screen name="MainTabs" component={MainTabs} />
      <Stack.Screen name="Profile" component={ProfileScreen} />
      <Stack.Screen name="EditPersonalDetails" component={EditPersonalDetailsScreen} />
      <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} />
      <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
      <Stack.Screen name="DeleteAccount" component={DeleteAccountScreen} />
      <Stack.Screen name="DetectionDetails" component={DetectionDetailsScreen} />
      <Stack.Screen name="MediaDetail" component={MediaDetailScreen} />
      <Stack.Screen name="RecordDetail" component={RecordDetailScreen} />
      <Stack.Screen name="AddContent" component={AddContentScreen} />
      <Stack.Screen name="VideoDetection" component={VideoDetectionScreen} />
    </Stack.Navigator>
  );
}
