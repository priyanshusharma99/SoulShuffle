import { enableFreeze } from 'react-native-screens';

// Activate native screen freezing across tabs so blurred tabs consume 0% CPU
enableFreeze(true);

import { Stack, DarkTheme, DefaultTheme, ThemeProvider, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';
import '../global.css';
import { SidebarProvider } from '@/context/SidebarContext';
import { NotificationProvider } from '@/context/NotificationContext';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useColorScheme } from '@/hooks/use-color-scheme';
import { useEffect } from 'react';
import { Asset } from 'expo-asset';
import { DeviceEventEmitter, LogBox } from 'react-native';

LogBox.ignoreLogs([
  '[RevenueCat]',
  'Purchases',
  'NamelessError',
  'There is no user identifier',
  'Billing service disconnected',
]);
import RevenueCatService from '@/services/revenueCatService';
import { syncCategoryImages } from '@/services/categoryService';
import AsyncStorage from '@react-native-async-storage/async-storage';

const CustomDarkTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: '#0F0608',
    card: '#271318',
    text: '#e2e8f0',
  },
};

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const router = useRouter();

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('app:logout', () => {
      // Directly replace with login — fade animation is already configured on the login screen.
      // No rootKey needed; that was causing the full black-screen flash.
      router.replace('/login');
    });
    return () => sub.remove();
  }, [router]);


  useEffect(() => {
    // Preload bundled onboarding & home hero slides into memory before screens render
    Asset.loadAsync([
      require('@/assets/images/onboarding_1.webp'),
      require('@/assets/images/onboarding_2.webp'),
      require('@/assets/images/onboarding_3.webp'),
      require('@/assets/images/onboarding_4.webp'),
      require('@/assets/images/onboarding_5.webp'),
      require('@/assets/images/home_slide_1.webp'),
      require('@/assets/images/home_slide_2.webp'),
      require('@/assets/images/home_slide_3.webp'),
      require('@/assets/images/home_slide_4.webp'),
      require('@/assets/images/home_slide_5.webp'),
      require('@/assets/images/home_slide_6.webp'),
      require('@/assets/images/home_slide_7.webp'),
      require('@/assets/images/home_slide_8.webp'),
    ]).catch(() => {});

    syncCategoryImages().catch(() => {});

    const initRC = async () => {
      // Try to get cached user ID so purchases map correctly on startup
      const userId = await AsyncStorage.getItem('cachedUserId');
      if (userId) {
        await RevenueCatService.initialize(userId);
      } else {
        // Fallback to anonymous init if not logged in
        await RevenueCatService.initialize('anonymous_user');
      }
    };
    initRC();
  }, []);

  return (
    <SafeAreaProvider>
      <ThemeProvider value={colorScheme === 'dark' ? CustomDarkTheme : DefaultTheme}>
        <SidebarProvider>
          <NotificationProvider>
            <Stack>
              <Stack.Screen name="login" options={{ headerShown: false, gestureEnabled: false, animation: "fade" }} />
              <Stack.Screen name="index" options={{ headerShown: false }} />
              <Stack.Screen name="welcome-guide" options={{ headerShown: false, animation: "fade" }} />
              <Stack.Screen name="questionnaire" options={{ headerShown: false, gestureEnabled: false }} />
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="notifications" options={{ headerShown: false }} />
              <Stack.Screen name="coin-toss" options={{ headerShown: false, presentation: 'card' }} />
              <Stack.Screen name="modal" options={{ presentation: 'modal', title: 'Modal' }} />
            </Stack>
            <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
          </NotificationProvider>
        </SidebarProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

