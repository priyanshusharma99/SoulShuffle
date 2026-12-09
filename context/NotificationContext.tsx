import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { Alert, Platform, Linking, AppState, AppStateStatus, DeviceEventEmitter } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import api from '@/services/api';
import GameSocket from '@/services/socketService';
import CustomAlertModal, { AlertConfig } from '@/components/CustomAlertModal';

const isExpoGo =
  Constants.appOwnership === 'expo' ||
  (Constants as any).executionEnvironment === 'storeClient';

// ─── Safely Load expo-notifications ──────────────────────────────────────────
// In Expo SDK 53+, importing expo-notifications statically on Android in Expo Go
// throws an immediate fatal error during module evaluation. We load it lazily.
let Notifications: any = null;
if (Platform.OS !== 'web') {
  try {
    Notifications = require('expo-notifications');
  } catch (err) {
    console.warn('[Notifications] Failed to load expo-notifications:', err);
    Notifications = null;
  }
}

// ─── Configure how notifications appear when the app is in the foreground ─────
try {
  if (Notifications?.setNotificationHandler) {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    });
  }
} catch (e) {
  console.warn('[Notifications] setNotificationHandler error:', e);
}

// ─── Types ────────────────────────────────────────────────────────────────────
export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  data?: {
    room_id?: string;
    send_id?: string;
    [key: string]: any;
  };
  is_read: boolean;
  created_at: string;
}

interface NotificationContextType {
  unreadCount: number;
  notifications: AppNotification[];
  isLoading: boolean;
  expoPushToken: string | null;
  fetchUnreadCount: () => Promise<void>;
  fetchNotifications: (page?: number) => Promise<void>;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  deleteNotification: (id: string) => Promise<void>;
  registerPushTokenWithBackend: () => Promise<void>;
  sendTestNotification: () => Promise<void>;
}

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

// ─── Setup Android Notification Channel ─────────────────────────────────────
let channelRegistered = false;
const setupAndroidChannel = async () => {
  if (channelRegistered) return;
  if (Platform.OS === 'android' && Notifications?.setNotificationChannelAsync) {
    try {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'SoulShuffle Notifications',
        description: 'Game alerts, partner dares, penalties, and reminders',
        importance: Notifications?.AndroidImportance?.MAX ?? 5,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#e11d48',
        enableVibrate: true,
        showBadge: true,
        sound: 'default',
        lockscreenVisibility: Notifications?.AndroidNotificationVisibility?.PUBLIC ?? 1,
        bypassDnd: false,
      });
      channelRegistered = true;
      console.log('[Notifications] Android default notification channel registered');
    } catch (e) {
      console.warn('[Notifications] setupAndroidChannel error:', e);
    }
  }
};

// ─── Provider ────────────────────────────────────────────────────────────────
export const NotificationProvider = ({ children }: { children: React.ReactNode }) => {
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [popupAlert, setPopupAlert] = useState<AlertConfig>({ visible: false, title: '', message: '' });
  const [isLoading, setIsLoading] = useState(false);
  const [expoPushToken, setExpoPushToken] = useState<string | null>(null);
  const shownNotificationIdsRef = useRef<Set<string>>(new Set());
  const lastRegisteredTokenRef = useRef<string | null>(null);
  const isRegisteringTokenRef = useRef(false);

  // Fetch unread count from REST API
  const fetchUnreadCount = useCallback(async () => {
    try {
      const token = await AsyncStorage.getItem('accessToken');
      if (!token) return;
      const res = await api.get('/notifications/unread-count');
      setUnreadCount(res.data?.data?.unread_count ?? 0);
    } catch (e) {
      // silently fail — bell will just show 0
    }
  }, []);

  // Fetch notification list
  const fetchNotifications = useCallback(async (page = 1) => {
    try {
      setIsLoading(true);
      const res = await api.get(`/notifications?page=${page}&limit=20`);
      const list: AppNotification[] = res.data?.data?.notifications ?? [];
      if (page === 1) {
        setNotifications(list);
      } else {
        setNotifications(prev => {
          const newMap = new Map(prev.map(n => [n.id, n]));
          list.forEach(n => newMap.set(n.id, n));
          return Array.from(newMap.values()).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        });
      }
    } catch (e) {
      // silently fail
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Mark single as read
  const markAsRead = useCallback(async (id: string) => {
    try {
      await api.patch(`/notifications/${id}/read`);
      setNotifications(prev =>
        prev.map(n => (n.id === id ? { ...n, is_read: true } : n))
      );
      setUnreadCount(prev => Math.max(0, prev - 1));
    } catch (e) {}
  }, []);

  // Mark all as read
  const markAllAsRead = useCallback(async () => {
    try {
      await api.patch('/notifications/read-all');
      setNotifications(prev => prev.map(n => ({ ...n, is_read: true })));
      setUnreadCount(0);
    } catch (e) {}
  }, []);

  // Delete a notification
  const deleteNotification = useCallback(async (id: string) => {
    try {
      await api.delete(`/notifications/${id}`);
      setNotifications(prev => prev.filter(n => n.id !== id));
    } catch (e) {}
  }, []);

  // Register push token with backend
  const registerPushTokenWithBackend = useCallback(async () => {
    if (Platform.OS === 'web') return;
    if (!Notifications) {
      return;
    }

    if (isRegisteringTokenRef.current) return;
    isRegisteringTokenRef.current = true;

    try {
      // 1. Ensure Android Channel is registered
      await setupAndroidChannel();

      // 2. Request / verify permissions
      let finalStatus = 'undetermined';
      try {
        const permResult = await Notifications?.getPermissionsAsync?.();
        const existingStatus = permResult?.status;
        finalStatus = existingStatus;

        if (existingStatus !== 'granted') {
          const reqResult = await Notifications?.requestPermissionsAsync?.({
            ios: {
              allowAlert: true,
              allowBadge: true,
              allowSound: true,
            },
          });
          finalStatus = reqResult?.status;
        }
      } catch (permErr) {
        console.warn('[Notifications] Permission error:', permErr);
        return;
      }

      if (finalStatus !== 'granted') {
        console.log('[Notifications] Permission not granted.');
        return;
      }

      // 3. Obtain Expo Push Token + Native FCM/APNs Device Token
      const projectId =
        Constants?.expoConfig?.extra?.eas?.projectId ??
        Constants?.easConfig?.projectId ??
        '700a805a-f330-491e-bbef-7be4cf40a047';

      let pushToken: string | null = null;
      let fcmToken: string | null = null;

      try {
        let tokenResult: any = null;
        try {
          tokenResult = await Notifications?.getExpoPushTokenAsync?.({
            projectId,
          });
        } catch (projErr) {
          console.warn('[Notifications] getExpoPushTokenAsync with projectId failed, trying default:', projErr);
          tokenResult = await Notifications?.getExpoPushTokenAsync?.();
        }

        pushToken = tokenResult?.data || null;
        if (pushToken) {
          console.log('[Notifications] Expo Push Token obtained:', pushToken);
          setExpoPushToken(pushToken);
          await AsyncStorage.setItem('expoPushToken', pushToken);
        }
      } catch (tokenErr) {
        console.warn('[Notifications] Failed to obtain Expo push token:', tokenErr);
      }

      try {
        const deviceTokenResult = await Notifications?.getDevicePushTokenAsync?.();
        const rawFcm = deviceTokenResult?.data;
        if (rawFcm && typeof rawFcm === 'string') {
          fcmToken = rawFcm;
          console.log('[Notifications] Native Device Push Token obtained:', rawFcm.substring(0, 20) + '...');
          await AsyncStorage.setItem('fcmPushToken', rawFcm);
        }
      } catch (deviceErr) {
        console.warn('[Notifications] Failed to obtain native device push token:', deviceErr);
      }

      // 4. Send token(s) + device timezone to backend if user is logged in
      const expoToSend = pushToken || (await AsyncStorage.getItem('expoPushToken'));
      const fcmToSend = fcmToken || (await AsyncStorage.getItem('fcmPushToken'));
      let deviceTimezone = 'Asia/Kolkata';
      try {
        deviceTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
      } catch {}
      const combinedKey = `${expoToSend || ''}|${fcmToSend || ''}|${deviceTimezone}`;

      if (expoToSend || fcmToSend || deviceTimezone) {
        const accessToken = await AsyncStorage.getItem('accessToken');
        if (accessToken && lastRegisteredTokenRef.current !== combinedKey) {
          try {
            await api.post('/notifications/register-push-token', {
              pushToken: expoToSend || undefined,
              fcmToken: fcmToSend || undefined,
              platform: Platform.OS,
              timezone: deviceTimezone,
            });
            lastRegisteredTokenRef.current = combinedKey;
            console.log('[Notifications] Push tokens + timezone registered on backend:', deviceTimezone);
          } catch (apiErr) {
            console.warn('[Notifications] Failed to send push token to backend:', apiErr);
          }
        }
      }
    } catch (err) {
      console.warn('[Notifications] registerPushTokenWithBackend error:', err);
    } finally {
      isRegisteringTokenRef.current = false;
    }
  }, []);

  // ── Register Push Token and Channel on mount ──────────────
  useEffect(() => {
    setupAndroidChannel();
    registerPushTokenWithBackend();
  }, [registerPushTokenWithBackend]);

  // ── Reset state on Logout ──────────────
  useEffect(() => {
    const logoutSub = DeviceEventEmitter.addListener('app:logout', () => {
      lastRegisteredTokenRef.current = null;
      shownNotificationIdsRef.current.clear();
      setNotifications([]);
      setUnreadCount(0);
    });
    return () => logoutSub.remove();
  }, []);

  // ── Re-sync on AppState foreground transition ──────────────
  useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (nextAppState === 'active') {
        fetchUnreadCount();
        registerPushTokenWithBackend();
      }
    };

    const sub = AppState.addEventListener('change', handleAppStateChange);
    return () => {
      sub.remove();
    };
  }, [fetchUnreadCount, registerPushTokenWithBackend]);

  // ── Track Foreground Remote Notifications & Handle Taps (Foreground / Background / Killed) ──
  useEffect(() => {
    if (Platform.OS === 'web') return;

    const resolveTargetScreen = (data: any) => {
      const explicitRoute = String(data?.route || '');
      if (explicitRoute) return explicitRoute;
      const t = String(data?.type || '');
      if (t.startsWith('COIN_TOSS')) return 'CoinToss';
      if (['PENALTY_RECEIVED', 'CARD_REJECTED', 'PENALTY_CARD_STOLEN', 'DEFLECT_CARD_EARNED', 'DEFLECT_LOW_WARNING', 'PENALTY_CLEARED', 'COMEBACK_AFTER_PENALTY'].includes(t)) return 'History';
      if (['SEND_BAN_RECEIVED', 'SEND_BAN_LIFTED', 'NEW_BUNDLE_AVAILABLE', 'BUNDLE_ENDING_SOON', 'PARTNER_GIFTED_BUNDLE', 'COUNTDOWN_BAN_LIFT'].includes(t)) return 'Store';
      if (['DAILY_STREAK_MILESTONE', 'STREAK_AT_RISK', 'STREAK_LOST', 'STREAK_SAVED', 'WEEKLY_RECAP', 'PROFILE_UPDATED', 'RELATIONSHIP_MILESTONE', 'COMPLETION_RATE_MILESTONE', 'LEVEL_UP', 'TOP_COUPLES_TIER', 'PARTNER_HIT_MILESTONE', 'MONTHLY_JOURNEY', 'COUNTDOWN_STREAK'].includes(t)) return 'Profile';
      if (['MANUAL_BROADCAST', 'MANUAL_SINGLE', 'ADMIN_BROADCAST'].includes(t) || data?.is_system_alert) return 'Popup';
      return 'Main';
    };

    const handleTapData = (data: any, contentTitle?: string, contentBody?: string) => {
      setTimeout(() => {
        try {
          const route = resolveTargetScreen(data);
          if (route === 'Popup') {
            router.push('/notifications');
            if (contentTitle || contentBody) {
              setPopupAlert({
                visible: true,
                type: 'info',
                title: contentTitle || 'SoulShuffle Announcement',
                message: contentBody || '',
                confirmText: 'OK',
              });
            }
          } else if (route === 'History') {
            router.push('/(tabs)/history');
          } else if (route === 'Store') {
            router.push('/(tabs)/store');
          } else if (route === 'CoinToss') {
            router.push('/(tabs)/coin-toss');
          } else if (route === 'Profile') {
            router.push('/(tabs)/profile');
          } else if (data?.room_id || data?.send_id || data?.card_id || route === 'Main') {
            router.push('/(tabs)');
            if (data?.room_id || data?.send_id || data?.card_id) {
              DeviceEventEmitter.emit('app:openCardSend', data);
            }
          } else {
            router.push('/notifications');
          }
        } catch (err) {
          console.warn('[Notifications] notification tap navigation error:', err);
        }
      }, 450);
    };

    let receivedSubscription: any;
    let responseSubscription: any;

    try {
      if (Notifications?.addNotificationReceivedListener) {
        receivedSubscription = Notifications.addNotificationReceivedListener((event: any) => {
          const notifId = event?.request?.content?.data?.notification_id;
          if (notifId) {
            shownNotificationIdsRef.current.add(String(notifId));
          }
          fetchUnreadCount();
        });
      }

      if (Notifications?.addNotificationResponseReceivedListener) {
        responseSubscription = Notifications.addNotificationResponseReceivedListener((response: any) => {
          const content = response?.notification?.request?.content;
          handleTapData(content?.data, content?.title, content?.body);
        });
      }

      // Cold-start tap when app was completely killed
      if (Notifications?.getLastNotificationResponseAsync) {
        Notifications.getLastNotificationResponseAsync()
          .then((lastResponse: any) => {
            if (lastResponse) {
              const content = lastResponse?.notification?.request?.content;
              handleTapData(content?.data, content?.title, content?.body);
            }
          })
          .catch(() => {});
      }
    } catch (subErr) {
      console.warn('[Notifications] notification listener setup error:', subErr);
    }

    return () => {
      receivedSubscription?.remove?.();
      responseSubscription?.remove?.();
    };
  }, [fetchUnreadCount]);

  // ── Socket: listen for new_notification & notification_count across full session lifecycle ──
  useEffect(() => {
    const handleNewNotification = async (notification: AppNotification) => {
      if (!notification) return;
      console.log('[NotificationContext] new_notification received:', notification);

      // Prepend to in-app list (prevent duplicates)
      setNotifications(prev => {
        if (prev.some(n => n.id === notification.id)) return prev;
        return [notification, ...prev];
      });

      // Bump unread count
      setUnreadCount(prev => prev + 1);

      // Display local tray notification ONLY if no remote push token is registered on this device.
      // When FCM/Expo push token is active, the backend remote push already displays the tray notification
      // (preventing duplicate Socket + FCM tray notifications for the same event).
      const notifIdStr = notification.id ? String(notification.id) : '';
      const alreadyShownByPush = notifIdStr && shownNotificationIdsRef.current.has(notifIdStr);
      const hasRemotePush = Boolean(lastRegisteredTokenRef.current || expoPushToken);

      if (!hasRemotePush && !alreadyShownByPush && Notifications?.scheduleNotificationAsync) {
        if (notifIdStr) shownNotificationIdsRef.current.add(notifIdStr);
        try {
          await setupAndroidChannel();
          await Notifications.scheduleNotificationAsync({
            ...(notifIdStr ? { identifier: notifIdStr } : {}),
            content: {
              title: notification.title || 'SoulShuffle',
              body: notification.body || 'You received a new card update!',
              data: { ...(notification.data || {}), notification_id: notification.id },
              sound: 'default',
              priority: Notifications?.AndroidNotificationPriority?.MAX ?? 'max',
              badge: 1,
            },
            trigger: Platform.OS === 'android' ? { channelId: 'default' } : null,
          });
        } catch (localErr) {
          console.warn('[NotificationContext] Failed to post local notification:', localErr);
        }
      }

      // Trigger beautiful in-app modal if it's a stolen penalty card
      if (notification.type === 'PENALTY_CARD_STOLEN' && notification.data) {
        DeviceEventEmitter.emit('app:showPenaltyGift', notification.data);
      }

      // Show immediate in-app Pop-up alert for Admin System Overall / Custom broadcasts
      if (
        notification.data?.is_system_alert ||
        notification.data?.route === 'Popup' ||
        notification.type === 'MANUAL_BROADCAST' ||
        notification.type === 'MANUAL_SINGLE'
      ) {
        setPopupAlert({
          visible: true,
          type: 'info',
          title: notification.title || 'SoulShuffle Announcement',
          message: notification.body || '',
          confirmText: 'OK',
        });
      }
    };

    const handleNotificationCount = (payload: { unread_count?: number }) => {
      if (typeof payload?.unread_count === 'number') {
        setUnreadCount(payload.unread_count);
      }
    };

    const handleSocketConnected = () => {
      fetchUnreadCount();
      registerPushTokenWithBackend();
    };

    GameSocket.on('new_notification', handleNewNotification);
    GameSocket.on('notification_count', handleNotificationCount);
    GameSocket.on('socket_connected', handleSocketConnected);

    // Fetch initial unread count
    fetchUnreadCount();

    return () => {
      GameSocket.off('new_notification', handleNewNotification);
      GameSocket.off('notification_count', handleNotificationCount);
      GameSocket.off('socket_connected', handleSocketConnected);
    };
  }, [fetchUnreadCount, registerPushTokenWithBackend]);

  // Send instant test notification (tests both backend push and Android local tray)
  const sendTestNotification = useCallback(async () => {
    try {
      // 1. Post to backend test endpoint to test remote push delivery
      await api.post('/notifications/send-test', {
        title: 'SoulShuffle Test 🔔',
        body: 'Remote push notifications are working perfectly!',
      }).catch(() => {});

      // 2. Also trigger instant notification directly in device notification bar
      if (Notifications?.scheduleNotificationAsync) {
        await setupAndroidChannel();
        await Notifications.scheduleNotificationAsync({
          content: {
            title: 'SoulShuffle Notification Bar 🔔',
            body: 'If you see this in your notification bar, permissions & system tray are working!',
            sound: 'default',
            priority: Notifications?.AndroidNotificationPriority?.MAX ?? 'max',
            badge: 1,
          },
          trigger: Platform.OS === 'android' ? { channelId: 'default' } : null,
        });
      }
    } catch (e) {
      console.warn('[NotificationContext] sendTestNotification error:', e);
    }
  }, []);

  return (
    <NotificationContext.Provider
      value={{
        unreadCount,
        notifications,
        isLoading,
        expoPushToken,
        fetchUnreadCount,
        fetchNotifications,
        markAsRead,
        markAllAsRead,
        deleteNotification,
        registerPushTokenWithBackend,
        sendTestNotification,
      }}
    >
      {children}
      <CustomAlertModal
        config={popupAlert}
        onClose={() => setPopupAlert((prev) => ({ ...prev, visible: false }))}
      />
    </NotificationContext.Provider>
  );
};

// ─── Hook ─────────────────────────────────────────────────────────────────────
export const useNotifications = () => {
  const context = useContext(NotificationContext);
  if (!context) throw new Error('useNotifications must be used within a NotificationProvider');
  return context;
};
