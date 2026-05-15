import { useEffect, useRef } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { useEventListener } from 'expo';
import { VideoView, useVideoPlayer, type VideoContentFit } from 'expo-video';

export type ExpoVideoEmbedProps = {
  uri: string;
  style: StyleProp<ViewStyle>;
  nativeControls?: boolean;
  contentFit?: VideoContentFit;
  loop?: boolean;
  /** When false, stays paused at the start (preview). */
  shouldPlay?: boolean;
  muted?: boolean;
  onPlaybackError?: () => void;
};

/**
 * Local file / remote URI playback via `expo-video` (replaces deprecated `expo-av` `Video`).
 */
export function ExpoVideoEmbed({
  uri,
  style,
  nativeControls = true,
  contentFit = 'contain',
  loop = false,
  shouldPlay = true,
  muted = false,
  onPlaybackError,
}: ExpoVideoEmbedProps) {
  const onErrRef = useRef(onPlaybackError);
  onErrRef.current = onPlaybackError;

  const player = useVideoPlayer(uri, (p) => {
    p.loop = loop;
    p.muted = muted;
  });

  useEffect(() => {
    player.loop = loop;
    player.muted = muted;
  }, [player, loop, muted]);

  useEffect(() => {
    if (shouldPlay) {
      void player.play();
    } else {
      player.pause();
      try {
        player.currentTime = 0;
      } catch {
        /* seek may fail before load */
      }
    }
  }, [player, shouldPlay]);

  useEventListener(player, 'statusChange', ({ status }) => {
    if (status === 'error') {
      onErrRef.current?.();
    }
  });

  return <VideoView player={player} style={style} nativeControls={nativeControls} contentFit={contentFit} />;
}
