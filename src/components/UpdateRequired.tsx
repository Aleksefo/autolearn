import { Linking, StyleSheet, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

/**
 * Download link of the build that replaces this one. Only set in the last update published to a
 * retired app version (`bun run release` does that after a new build), never in a build itself.
 */
export const UPDATE_REQUIRED_URL =
  process.env.EXPO_PUBLIC_UPDATE_REQUIRED_URL ?? '';

/** Shown instead of the app once this version can no longer receive updates. */
export function UpdateRequired() {
  const colors = useTheme();

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Text variant="heading" style={styles.centered}>
        Update required
      </Text>
      <Text color="textSecondary" style={styles.centered}>
        This version of Autolearn is no longer updated. Download the new version
        and install it over this one. Do not uninstall first: your word pairs
        stay on this phone only if the app is replaced, not removed.
      </Text>
      <Button
        title="Download the new version"
        onPress={() => void Linking.openURL(UPDATE_REQUIRED_URL)}
        style={styles.action}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
    padding: Spacing.five,
  },
  centered: {
    textAlign: 'center',
  },
  action: {
    marginTop: Spacing.two,
  },
});
