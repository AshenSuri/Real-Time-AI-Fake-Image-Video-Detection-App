/**
 * Resets the root stack to the Auth screen (works from nested MainStack screens).
 */

import { CommonActions } from '@react-navigation/native';

/**
 * @param {import('@react-navigation/native').NavigationProp<Record<string, object | undefined>>} navigation
 */
export function resetNavigationToAuth(navigation) {
  let parent = navigation.getParent?.();
  let root = navigation;
  while (parent) {
    root = parent;
    parent = parent.getParent?.();
  }
  root.dispatch(
    CommonActions.reset({
      index: 0,
      routes: [{ name: 'Auth' }],
    }),
  );
}
