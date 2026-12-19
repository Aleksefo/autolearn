import { Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import {
  UPDATE_REQUIRED_URL,
  UpdateRequired,
} from '@/components/UpdateRequired';
import { NavigationThemes } from '@/constants/theme';
import { useColorScheme } from '@/hooks/useColorScheme';

export default function RootLayout() {
  const scheme = useColorScheme();

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={NavigationThemes[scheme]}>
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
        {UPDATE_REQUIRED_URL ? (
          <UpdateRequired />
        ) : (
          <Stack>
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="settings" options={{ title: 'Settings' }} />
          </Stack>
        )}
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
