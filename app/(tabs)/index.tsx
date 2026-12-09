import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  View,
  Text,
  ScrollView,
  Image,
  TouchableOpacity,
  Platform,
  StatusBar,
  TextInput,
  ActivityIndicator,
  Alert,
  AppState,
  useWindowDimensions,
  DeviceEventEmitter,
  KeyboardAvoidingView,
  Keyboard,
  Modal,
  RefreshControl,
} from "react-native";
import PendingDaresCarousel from "@/components/PendingDaresCarousel";
import HomeHeroSlider from "@/components/HomeHeroSlider";
import { SafeAreaView } from "react-native-safe-area-context";
import { getCardImage } from '@/utils/cardUtils';
import { syncCategoryImages } from '@/services/categoryService';
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from 'expo-linear-gradient';
import * as Clipboard from "expo-clipboard";
import { router, useRouter } from "expo-router";
import {
  createRoom,
  joinRoom,
  getActiveRoom,
  fetchCardSends,
  acceptCardSend,
  rejectCardSend,
  completeCardSend,
  confirmCardSend,
  deflectCardSend,
  fetchDeflectCards,
  leaveRoom,
  clearRoomCache,
  Room,
  ExpiryType,
  fetchRoomHistory,
} from "@/services/roomService";
import { fetchAvailableDeck } from "@/services/cardService";
import GameSocket from "@/services/socketService";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { useSidebar } from "@/context/SidebarContext";
import { useNotifications } from "@/context/NotificationContext";
import { getMyProfile, getMyProfileCached } from "@/services/authService";
import { useUserAvatar } from "@/hooks/use-user-avatar";
import AvatarImage from "@/components/AvatarImage";
import { ANIMATED_AVATARS } from "@/constants/avatars";
import AsyncStorage from "@react-native-async-storage/async-storage";
import api from "@/services/api";

import CountdownTimer from "@/components/CountdownTimer";
import { HomeRoomSkeleton, HomePickedSkeleton, HomeMomentsSkeleton } from "@/components/HomeSkeleton";

class ErrorBoundary extends React.Component<
  any,
  { hasError: boolean; error: Error | null }
> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("Dashboard caught error:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <View
          style={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            padding: 24,
            backgroundColor: '#0e0609',
          }}
        >
          <Ionicons name="sparkles" size={44} color="#FF296D" style={{ marginBottom: 16 }} />
          <Text style={{ color: "#FFFFFF", fontWeight: "bold", fontSize: 20, marginBottom: 8, textAlign: 'center' }}>
            Reconnecting Your Dashboard
          </Text>
          <Text style={{ color: "rgba(255,255,255,0.7)", textAlign: "center", fontSize: 13, marginBottom: 24, lineHeight: 19 }}>
            Your connection data and cards are completely safe. Tap below to refresh your view.
          </Text>
          <TouchableOpacity
            onPress={() => this.setState({ hasError: false, error: null })}
            activeOpacity={0.85}
            style={{
              backgroundColor: '#FF296D',
              paddingHorizontal: 28,
              paddingVertical: 14,
              borderRadius: 24,
              shadowColor: '#FF296D',
              shadowOffset: { width: 0, height: 4 },
              shadowOpacity: 0.4,
              shadowRadius: 10,
              elevation: 6,
            }}
          >
            <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 15 }}>Reload Dashboard</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

import {
  COUPLE_PHOTOS,
  getDailyCouplePhotoIndex,
} from "@/constants/couplePhotos";
const coupleCover = COUPLE_PHOTOS[0].source;

// Helper to normalize the card send records from the backend API
const normalizeSendRecord = (send: any) => {
  if (!send) return null;
  if (send.card && !send.cards) return send;

  const cardObj = send.cards || {};
  const rawCat = cardObj.card_categories?.name || "GENERAL";
  const cleanCategory = rawCat.split("_")[0].toUpperCase();

  const difficulty = (cardObj.attributes?.difficulty || "MEDIUM").toUpperCase();
  const timeRequirement = cardObj.attributes?.time || "30 mins";
  const description =
    cardObj.power_description ||
    cardObj.attributes?.description ||
    "No description available.";
  const title = cardObj.name || "Unnamed Challenge";

  let imageUrl = cardObj.image_url || null;

  return {
    ...send,
    id: send.id || send.send_id,
    created_at: send.sent_at || send.created_at || new Date().toISOString(),
    card: {
      title,
      category: cleanCategory,
      difficulty,
      time_requirement: timeRequirement,
      description,
      image_url: imageUrl,
    },
  };
};

const calculateStreak = (sends: any[]) => {
  if (!sends || sends.length === 0) return 0;

  // Extract unique local YYYY-MM-DD dates for each send
  const dates = Array.from(
    new Set(
      sends
        .map((s) => {
          if (!s.created_at) return null;
          const d = new Date(s.created_at);
          if (isNaN(d.getTime())) return null;
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        })
        .filter(Boolean) as string[],
    ),
  ).sort((a, b) => b.localeCompare(a)); // Sort descending (latest first)

  if (dates.length === 0) return 0;

  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;

  // If latest activity is not today and not yesterday, the streak is broken
  if (dates[0] !== todayStr && dates[0] !== yesterdayStr) {
    return 0;
  }

  let streak = 1;
  let currentDate = new Date(dates[0]);

  for (let i = 1; i < dates.length; i++) {
    const expectedPrevDate = new Date(currentDate);
    expectedPrevDate.setDate(expectedPrevDate.getDate() - 1);
    const expectedPrevStr = `${expectedPrevDate.getFullYear()}-${String(expectedPrevDate.getMonth() + 1).padStart(2, "0")}-${String(expectedPrevDate.getDate()).padStart(2, "0")}`;

    if (dates[i] === expectedPrevStr) {
      streak++;
      currentDate = expectedPrevDate;
    } else {
      break; // streak is broken
    }
  }

  return streak;
};


import CustomAlertModal, { AlertConfig } from '@/components/CustomAlertModal';
import FreePlanEndModal from '@/components/FreePlanEndModal';

// Module-level in-memory cache for instant zero-latency tab switching
let memoryDashboardRoom: Room | null = null;
let memoryDashboardCardSends: any[] = [];
let memoryDashboardDeckCards: any[] = [];
let memoryDashboardUserName = "";
let memoryDashboardCurrentUserId: string | null = null;
let memoryDashboardRoomHistory: any[] = [];

export default function Dashboard() {
  const router = useRouter();
  const { openSidebar } = useSidebar();
  const { unreadCount, registerPushTokenWithBackend } = useNotifications();
  const userAvatar = useUserAvatar();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === "dark";
  const [customAlert, setCustomAlert] = useState<AlertConfig>({ visible: false, title: '', message: '' });
  const { width } = useWindowDimensions();

  // ── Room State ─────────────────────────────────────────
  const [activeRoom, setActiveRoom] = useState<Room | null>(memoryDashboardRoom);
  const [roomLoading, setRoomLoading] = useState(!memoryDashboardRoom);
  const [refreshing, setRefreshing] = useState(false);
  const [localPendingChallenges, setLocalPendingChallenges] = useState<any[]>(
    [],
  );
  const [roomModalVisible, setRoomModalVisible] = useState(false);
  const [roomModalTab, setRoomModalTab] = useState<"create" | "join">("create");
  const [selectedExpiry, setSelectedExpiry] = useState<ExpiryType>("7_DAYS");
  const [joinCode, setJoinCode] = useState("");
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState("");
  const [copiedCode, setCopiedCode] = useState(false);
  const [isLeavingRoom, setIsLeavingRoom] = useState(false);
  const [cardSends, setCardSends] = useState<any[]>(memoryDashboardCardSends);
  const [deckCards, setDeckCards] = useState<any[]>(memoryDashboardDeckCards);

  // ── Modals & UI State ──
  const [penaltyGiftModalVisible, setPenaltyGiftModalVisible] = useState(false);
  const [penaltyGiftCard, setPenaltyGiftCard] = useState<any>(null);
  const [showPlansModal, setShowPlansModal] = useState(false);
  const [plansModalReason, setPlansModalReason] = useState<'free_ended' | 'home_banner' | 'manual' | 'paid_ended' | 'plan_expired' | 'room_30_days'>('free_ended');
  const [lastRoomExpiryType, setLastRoomExpiryType] = useState<string | null>(null);
  const hasAutoPromptedPlanModalRef = useRef(false);

  const [currentUserId, setCurrentUserId] = useState<string | null>(memoryDashboardCurrentUserId);
  const [journeyPriceLabel, setJourneyPriceLabel] = useState("₹299");

  useEffect(() => {
    api.get('/plans/membership')
      .then((res) => {
        const activePlans = res?.data?.data?.active_plans;
        const primary = activePlans ? (Object.values(activePlans).find((p: any) => p?.enabled !== false) as any) : null;
        if (primary?.price) setJourneyPriceLabel(String(primary.price));
        else if (primary?.price_numeric) setJourneyPriceLabel(`₹${primary.price_numeric}`);
      })
      .catch(() => {});
  }, []);
  const [userName, setUserName] = useState(memoryDashboardUserName);
  const [partnerName, setPartnerName] = useState("Partner");
  const [partnerAvatar, setPartnerAvatar] = useState<string | null>(
    ANIMATED_AVATARS[1].url,
  );

  // ── Load cached profile & active room instantly on mount (ZERO NETWORK BLOCK) ─────────────
  useEffect(() => {
    registerPushTokenWithBackend();
    const loadCachedState = async () => {
      try {
        // Fetch ALL local data in one single atomic disk read (~3ms)
        const keys = [
          "cachedActiveRoom",
          "cachedCardSends",
          "cachedDeckCards",
          "cachedRoomHistory",
          "cachedUserName",
          "cachedUserId",
          "cachedUserAvatar",
        ];
        const entries = await AsyncStorage.multiGet(keys);
        const cacheMap: Record<string, string | null> = {};
        for (const [k, v] of entries) {
          cacheMap[k] = v;
        }

        // 1. Instant User details
        const storedUserId = cacheMap["cachedUserId"];
        const storedUserName = cacheMap["cachedUserName"];
        const storedAvatar = cacheMap["cachedUserAvatar"];
        if (storedUserId) {
          memoryDashboardCurrentUserId = storedUserId;
          setCurrentUserId(storedUserId);
        }
        if (storedUserName && storedUserName !== "User") {
          memoryDashboardUserName = storedUserName;
          setUserName(storedUserName);
        }
        if (storedAvatar && !storedAvatar.includes("dicebear")) {
          // Keep custom avatar if stored
        }

        // 2. Instant Active Room & Partner info
        if (cacheMap["cachedActiveRoom"]) {
          try {
            const cachedRoom = JSON.parse(cacheMap["cachedActiveRoom"]);
            if (cachedRoom && cachedRoom.id) {
              memoryDashboardRoom = cachedRoom;
              setActiveRoom(cachedRoom);
              setRoomLoading(false);

              // Instantly resolve partner details directly from room
              const isHost = (storedUserId === cachedRoom.host_id);
              const pName = isHost ? cachedRoom.partner_name : cachedRoom.host_name;
              const pAvatar = isHost ? cachedRoom.partner_avatar : cachedRoom.host_avatar;
              if (pName) setPartnerName(pName);
              if (pAvatar && !pAvatar.includes("dicebear")) setPartnerAvatar(pAvatar);
            }
          } catch {}
        }

        // 3. Instant Recent Moments & Pending Dares
        if (cacheMap["cachedCardSends"]) {
          try {
            const parsed = JSON.parse(cacheMap["cachedCardSends"]);
            if (Array.isArray(parsed) && parsed.length > 0) {
              memoryDashboardCardSends = parsed;
              setCardSends(parsed);
            }
          } catch {}
        }

        // 4. Instant Picked for You cards
        if (cacheMap["cachedDeckCards"]) {
          try {
            const parsed = JSON.parse(cacheMap["cachedDeckCards"]);
            if (Array.isArray(parsed) && parsed.length > 0) {
              memoryDashboardDeckCards = parsed;
              setDeckCards(parsed);
            }
          } catch {}
        }

        // 5. Instant Room History
        if (cacheMap["cachedRoomHistory"]) {
          try {
            const parsed = JSON.parse(cacheMap["cachedRoomHistory"]);
            if (Array.isArray(parsed) && parsed.length > 0) {
              memoryDashboardRoomHistory = parsed;
              setRoomHistoryData(parsed);
            }
          } catch {}
        }

        // Profile API refresh in parallel non-blocking background
        getMyProfileCached().then(profile => {
          if (profile?.id && !storedUserId) {
            memoryDashboardCurrentUserId = profile.id;
            setCurrentUserId(profile.id);
          }
          if (profile?.firstName && (!storedUserName || storedUserName === "User")) {
            memoryDashboardUserName = profile.firstName;
            setUserName(profile.firstName);
          }
        }).catch(() => {});

        // Check if user has seen welcome guide on their first visit
        const hasSeenGuide = await AsyncStorage.getItem("hasSeenWelcomeGuide");
        if (!hasSeenGuide) {
          await AsyncStorage.setItem("hasSeenWelcomeGuide", "true");
          setTimeout(() => {
            try {
              navigateTo("/welcome-guide");
            } catch (err) {
              console.warn("[Dashboard] Welcome guide nav error:", err);
            }
          }, 600);
        }

        const savedExpiry = await AsyncStorage.getItem("lastRoomExpiryType");
        if (savedExpiry) setLastRoomExpiryType(savedExpiry);

      } catch (e) {
        console.log("Failed to load cached profile or room in dashboard:", e);
      } finally {
        setRoomLoading(false);
      }
    };
    loadCachedState();
  }, []);

  // Safety watchdog: ensure skeletons never stay visible longer than 1 second
  useEffect(() => {
    const timer = setTimeout(() => {
      setRoomLoading(false);
    }, 1000);
    return () => clearTimeout(timer);
  }, []);
  const [deflectCardsCount, setDeflectCardsCount] = useState(0);
  const [deflectCards, setDeflectCards] = useState<any[]>([]);
  const [selectedReceivedCard, setSelectedReceivedCard] = useState<any | null>(
    null,
  );
  const [showDeflectDropdown, setShowDeflectDropdown] = useState(false);
  const [dismissedCardIds, setDismissedCardIds] = useState<string[]>([]);
  const [currentPhotoIndex, setCurrentPhotoIndex] = useState(() =>
    getDailyCouplePhotoIndex(),
  );
  const [roomHistoryData, setRoomHistoryData] = useState<any[]>(memoryDashboardRoomHistory);
  const [heroHeartFilled, setHeroHeartFilled] = useState(false);
  const [likedMoments, setLikedMoments] = useState<Record<string, boolean>>({});

  const toggleHeroHeart = () => {
    setHeroHeartFilled((prev) => !prev);
  };

  const toggleMomentHeart = (id: string) => {
    setLikedMoments((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const getGreetingTime = () => {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 12) return 'Good morning,';
    if (hour >= 12 && hour < 17) return 'Good afternoon,';
    if (hour >= 17 && hour < 22) return 'Good evening,';
    return 'Good night,';
  };

  const [greetingText, setGreetingText] = useState(getGreetingTime);

  useEffect(() => {
    const updateGreeting = () => setGreetingText(getGreetingTime());
    updateGreeting();
    const interval = setInterval(updateGreeting, 60000); // Check every minute
    return () => clearInterval(interval);
  }, []);

  const handleNextCouplePhoto = useCallback(() => {
    setCurrentPhotoIndex((prev) => (prev + 1) % COUPLE_PHOTOS.length);
  }, []);

  // Automatically open received cards popup from cardSends state or instant notification tap
  useEffect(() => {
    // 1. Instant popup trigger from notification tap event
    const tapSub = DeviceEventEmitter.addListener(
      "app:openCardSend",
      (data: any) => {
        if (data?.card_id || data?.send_id) {
          // Attempt to find full card record in cardSends or construct instant payload
          const match = cardSends.find(
            (c) => (c.id === data.send_id || c.card_id === data.card_id) &&
                   (!currentUserId || (c.receiver_id ? c.receiver_id === currentUserId : c.sender_id !== currentUserId)),
          );
          if (match) {
            setSelectedReceivedCard(match);
          } else if (data?.title || data?.cards) {
            const normalized = normalizeSendRecord(data);
            if (!currentUserId || (normalized?.receiver_id ? normalized.receiver_id === currentUserId : normalized?.sender_id !== currentUserId)) {
              setSelectedReceivedCard(normalized);
            }
          }
        }
      },
    );

    // 2. Normal check when cardSends changes
    if (currentUserId && !selectedReceivedCard) {
      const unhandledReceivedCards = cardSends.filter(
        (c) =>
          c.status === "SENT" &&
          (c.receiver_id ? c.receiver_id === currentUserId : c.sender_id !== currentUserId) &&
          !c.id.toString().startsWith("dummy"),
      );

      const firstNewCard = unhandledReceivedCards.find(
        (c) => !dismissedCardIds.includes(c.id),
      );
      if (firstNewCard) {
        setSelectedReceivedCard(firstNewCard);
      }
    }

    return () => {
      tapSub.remove();
    };
  }, [cardSends, currentUserId, selectedReceivedCard, dismissedCardIds]);

  // Load cached partner name & avatar when activeRoom changes
  useEffect(() => {
    const loadCachedPartnerDetails = async () => {
      if (activeRoom) {
        // 1. Partner Name
        const cachedName = await AsyncStorage.getItem(
          `partnerName_${activeRoom.id}`,
        );
        if (cachedName) {
          setPartnerName(cachedName);
        } else {
          const resolved =
            currentUserId === activeRoom.host_id
              ? activeRoom.partner_name
              : activeRoom.host_name;
          if (resolved) {
            setPartnerName(resolved);
            await AsyncStorage.setItem(
              `partnerName_${activeRoom.id}`,
              resolved,
            );
          } else {
            setPartnerName("Partner");
          }
        }

        // 2. Partner Avatar
        let resolvedAvatar =
          currentUserId === activeRoom.host_id
            ? activeRoom.partner_avatar
            : activeRoom.host_avatar;
            
        if (resolvedAvatar?.includes("dicebear")) resolvedAvatar = null;

        if (resolvedAvatar) {
          setPartnerAvatar(resolvedAvatar);
          await AsyncStorage.setItem(
            `partnerAvatar_${activeRoom.id}`,
            resolvedAvatar,
          );
        } else {
          let cachedAvatar = await AsyncStorage.getItem(
            `partnerAvatar_${activeRoom.id}`,
          );
          if (cachedAvatar?.includes("dicebear")) cachedAvatar = null;
          
          if (cachedAvatar) {
            setPartnerAvatar(cachedAvatar);
          } else {
            setPartnerAvatar(ANIMATED_AVATARS[1].url);
          }
        }
      }
    };
    loadCachedPartnerDetails();
  }, [
    activeRoom?.id,
    activeRoom?.status,
    activeRoom?.partner_id,
    activeRoom?.host_avatar,
    activeRoom?.partner_avatar,
    currentUserId,
  ]);

  // Share name & avatar callback
  const shareInfoWithPartner = useCallback(() => {
    if (
      activeRoom &&
      activeRoom.status === "ACTIVE" &&
      (userName || userAvatar)
    ) {
      console.log("Broadcasting partner info to partner:", {
        userName,
        userAvatar,
      });
      GameSocket.sendGameEvent(activeRoom.code, "PARTNER_INFO", {
        first_name: userName,
        avatar_url: userAvatar,
      });
    }
  }, [activeRoom?.code, activeRoom?.status, userName, userAvatar]);

  // Trigger name & avatar share after room loads or joins
  useEffect(() => {
    if (
      activeRoom &&
      activeRoom.status === "ACTIVE" &&
      (userName || userAvatar)
    ) {
      const timer = setTimeout(() => {
        shareInfoWithPartner();
      }, 1200);
      return () => clearTimeout(timer);
    }
  }, [
    activeRoom?.code,
    activeRoom?.status,
    userName,
    userAvatar,
    shareInfoWithPartner,
  ]);

  // Find pending challenges
  const pendingChallenges = cardSends.filter((c) => c.status === "SENT" || c.status === "IN_PROGRESS" || c.status === "ACCEPTED") || [];
  const activeChallenges =
    cardSends.filter(
      (c) => c.status === "IN_PROGRESS",
    ) || [];
  const activeChallenge =
    activeChallenges.length > 0 ? activeChallenges[0] : null;
  const completedChallenges =
    cardSends.filter(
      (c) =>
        c.status === "COMPLETED" ||
        c.status === "DEFLECTED" ||
        c.status === "EXPIRED",
    ) || [];

  const finishedDaresCount = cardSends.filter(
    (c) => c.status === "COMPLETED",
  ).length;
  const currentStreak = calculateStreak(cardSends);

  const displayPendingChallenges = pendingChallenges;
  const cardHistoryList =
    roomHistoryData.length > 0
      ? roomHistoryData
      : completedChallenges.length > 0
        ? completedChallenges
        : cardSends;

  // ── Fast Refresh Card Sends Only (Zero Room Overhead) ───
  const refreshCardSendsOnly = useCallback(
    async (roomId?: string) => {
      const targetRoomId = roomId || activeRoom?.id;
      if (!targetRoomId) return;
      try {
        const sends = await fetchCardSends(targetRoomId);
        const rawSends = sends?.sends || sends || [];
        const normalized = rawSends.map(normalizeSendRecord).filter(Boolean);
        memoryDashboardCardSends = normalized;
        setCardSends(normalized);
        AsyncStorage.setItem("cachedCardSends", JSON.stringify(normalized)).catch(() => {});
      } catch (e) {
        // silently fail
      }
    },
    [activeRoom?.id],
  );

  // ── Fetch Active Room on Mount & Full Sync ─────────────
  const isFetchingRoomRef = useRef(false);

  const fetchActiveRoom = useCallback(async (silent = false) => {
    if (isFetchingRoomRef.current) return;
    isFetchingRoomRef.current = true;

    try {
      if (!silent) {
        setRoomLoading(true);
      }

      // Fast cached profile lookup
      try {
        const profile = await getMyProfileCached();
        if (profile?.id) setCurrentUserId(profile.id);
        if (profile?.firstName) setUserName(profile.firstName);
      } catch (err) {
        // silently fallback
      }

      let room: Room | null = null;
      try {
        room = await getActiveRoom();
      } catch (apiErr: any) {
        // Do NOT wipe active room on network failure/timeout!
        return;
      }

      setActiveRoom(room);
      memoryDashboardRoom = room;

      if (room) {
        await AsyncStorage.setItem("cachedActiveRoom", JSON.stringify(room));
        await AsyncStorage.setItem("activeRoomId", room.id);
        if (room.expiry_type) {
          await AsyncStorage.setItem("lastRoomExpiryType", room.expiry_type);
          await AsyncStorage.setItem("lastRoomId", room.id);
          setLastRoomExpiryType(room.expiry_type);
        }

        // ⚡ Fire ALL data fetches in parallel — no more waiting one-by-one
        const [sendsResult, deckResult, historyResult, deflectResult] = await Promise.allSettled([
          fetchCardSends(room.id),
          fetchAvailableDeck(room.id),
          fetchRoomHistory(room.id),
          fetchDeflectCards(room.id),
        ]);

        if (sendsResult.status === "fulfilled") {
          const rawSends = sendsResult.value?.sends || sendsResult.value || [];
          const normalized = rawSends.map(normalizeSendRecord).filter(Boolean);
          memoryDashboardCardSends = normalized;
          setCardSends(normalized);
          AsyncStorage.setItem("cachedCardSends", JSON.stringify(normalized)).catch(() => {});
        }

        if (deckResult.status === "fulfilled") {
          const deck = Array.isArray(deckResult.value) ? deckResult.value : [];
          memoryDashboardDeckCards = deck;
          setDeckCards(deck);
          AsyncStorage.setItem("cachedDeckCards", JSON.stringify(deck)).catch(() => {});
        }

        if (historyResult.status === "fulfilled") {
          const history = Array.isArray(historyResult.value) ? historyResult.value : [];
          memoryDashboardRoomHistory = history;
          setRoomHistoryData(history);
          AsyncStorage.setItem("cachedRoomHistory", JSON.stringify(history)).catch(() => {});
        }

        if (deflectResult.status === "fulfilled" && deflectResult.value) {
          setDeflectCardsCount(deflectResult.value?.total || 0);
          setDeflectCards(deflectResult.value?.deflect_cards || []);
        } else {
          setDeflectCardsCount(0);
          setDeflectCards([]);
        }
      } else {
        // Explicitly no room from server
        memoryDashboardRoom = null;
        memoryDashboardCardSends = [];
        memoryDashboardDeckCards = [];
        memoryDashboardRoomHistory = [];
        await AsyncStorage.removeItem("cachedActiveRoom");
        await AsyncStorage.removeItem("activeRoomId");
        setCardSends([]);
        setDeflectCardsCount(0);
        setDeflectCards([]);
        AsyncStorage.getItem("lastRoomExpiryType").then(ext => {
          if (ext) setLastRoomExpiryType(ext);
        }).catch(() => {});
      }
    } catch (err) {
      // silently handle
    } finally {
      isFetchingRoomRef.current = false;
      setRoomLoading(false);
      setRefreshing(false);
    }
  }, []);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchActiveRoom(false);
  }, [fetchActiveRoom]);

  useEffect(() => {
    syncCategoryImages().catch(() => {});
    fetchActiveRoom(true);
    const sub = DeviceEventEmitter.addListener("app:refreshDashboard", () => {
      syncCategoryImages().catch(() => {});
      fetchActiveRoom(true);
    });
    const resetAllDashboardState = () => {
      memoryDashboardRoom = null;
      memoryDashboardCardSends = [];
      memoryDashboardDeckCards = [];
      memoryDashboardRoomHistory = [];
      memoryDashboardUserName = "";
      memoryDashboardCurrentUserId = null;
      setActiveRoom(null);
      setCardSends([]);
      setDeckCards([]);
      setDeflectCardsCount(0);
      setDeflectCards([]);
      setLocalPendingChallenges([]);
      setRoomHistoryData([]);
      setPartnerName("Partner");
      setPartnerAvatar(ANIMATED_AVATARS[1].url);
      setRoomLoading(false);
    };

    const clearRoomSub = DeviceEventEmitter.addListener("app:clearRoom", resetAllDashboardState);
    const logoutSub = DeviceEventEmitter.addListener("app:logout", resetAllDashboardState);
    const penaltyGiftSub = DeviceEventEmitter.addListener(
      "app:showPenaltyGift",
      (cardData: any) => {
        setPenaltyGiftCard(cardData);
        setPenaltyGiftModalVisible(true);
      },
    );
    return () => {
      sub.remove();
      clearRoomSub.remove();
      logoutSub.remove();
      penaltyGiftSub.remove();
    };
  }, [fetchActiveRoom]);

  // ── Socket Initialization & Lifecycle ───────────────────
  useEffect(() => {
    const setupSocket = async () => {
      if (activeRoom) {
        await GameSocket.initialize();
        GameSocket.joinRoom(activeRoom.code);
      }
    };
    setupSocket();
  }, [activeRoom?.code]);

  useEffect(() => {
    const handlePartnerJoined = (payload: any) => {
      fetchActiveRoom(true);
      if (payload?.partnerName) setPartnerName(payload.partnerName);
      if (payload?.partnerAvatar) {
        if (!payload.partnerAvatar.includes("dicebear")) {
          setPartnerAvatar(payload.partnerAvatar);
        }
      }
      // Share our own info back to partner
      shareInfoWithPartner();
    };

    const handleRoomLeft = async (payload: any) => {
      setActiveRoom(null);
      setCardSends([]);
      setDeflectCardsCount(0);
      setDeflectCards([]);
      setLocalPendingChallenges([]);
      setRoomHistoryData([]);
      setPartnerName("Partner");
      setPartnerAvatar(ANIMATED_AVATARS[1].url);
      setRoomLoading(false);

      await clearRoomCache(payload?.room_id || activeRoom?.id);
      DeviceEventEmitter.emit("app:clearRoom");
      DeviceEventEmitter.emit("room:updated");

      if (payload?.left_by && payload.left_by !== currentUserId) {
        setCustomAlert({ visible: true, title: "Room Closed", message: "Your partner has left the room. You can now create or join a new room." });
      }
    };

    const handleGameEvent = async (payload: any) => {
      if (payload.eventType === "PARTNER_INFO") {
        const { first_name, avatar_url } = payload.data || {};
        if (first_name) {
          setPartnerName(first_name);
          if (activeRoom) {
            await AsyncStorage.setItem(
              `partnerName_${activeRoom.id}`,
              first_name,
            );
          }
        }
        if (avatar_url) {
          setPartnerAvatar(avatar_url);
          if (activeRoom) {
            await AsyncStorage.setItem(
              `partnerAvatar_${activeRoom.id}`,
              avatar_url,
            );
          }
        }
      } else if (
        payload.eventType === "CHALLENGE_SENT" ||
        payload.eventType === "CARD_RECEIVED" ||
        payload.eventType === "CARD_ACCEPTED" ||
        payload.eventType === "CARD_DEFLECTED" ||
        payload.eventType === "CARD_COMPLETED" ||
        payload.eventType === "CARD_CONFIRMED" ||
        payload.eventType === "CARD_REJECTED"
      ) {
        refreshCardSendsOnly();
      } else {
        fetchActiveRoom(true);
      }
    };

    const handlePartnerAvatarUpdated = async (data: any) => {
      if (data && data.avatar_url) {
        if (data.avatar_url.includes("dicebear")) return;
        setPartnerAvatar(data.avatar_url);
        if (activeRoom) {
          await AsyncStorage.setItem(`partnerAvatar_${activeRoom.id}`, data.avatar_url);
        }
      }
    };

    const handleCardAction = () => {
      refreshCardSendsOnly();
    };

    const handleCardRejected = (payload: any) => {
      refreshCardSendsOnly();
      if (payload?.card_transferred) {
        DeviceEventEmitter.emit("app:showPenaltyGift", payload.card_transferred);
      }
    };

    GameSocket.on("partner_joined", handlePartnerJoined);
    GameSocket.on("room_updated", handlePartnerJoined);
    GameSocket.on("game_event", handleGameEvent);
    GameSocket.on("partner_left", handleRoomLeft);
    GameSocket.on("room_left", handleRoomLeft);
    GameSocket.on("room_closed", handleRoomLeft);
    GameSocket.on("partner_avatar_updated", handlePartnerAvatarUpdated);
    GameSocket.on("card_received", handleCardAction);
    GameSocket.on("card_accepted", handleCardAction);
    GameSocket.on("card_deflected", handleCardAction);
    GameSocket.on("card_completed_by_receiver", handleCardAction);
    GameSocket.on("card_confirmed", handleCardAction);
    GameSocket.on("card_rejected", handleCardRejected);

    return () => {
      GameSocket.off("partner_joined", handlePartnerJoined);
      GameSocket.off("room_updated", handlePartnerJoined);
      GameSocket.off("game_event", handleGameEvent);
      GameSocket.off("partner_left", handleRoomLeft);
      GameSocket.off("room_left", handleRoomLeft);
      GameSocket.off("room_closed", handleRoomLeft);
      GameSocket.off("partner_avatar_updated", handlePartnerAvatarUpdated);
      GameSocket.off("card_received", handleCardAction);
      GameSocket.off("card_accepted", handleCardAction);
      GameSocket.off("card_deflected", handleCardAction);
      GameSocket.off("card_completed_by_receiver", handleCardAction);
      GameSocket.off("card_confirmed", handleCardAction);
      GameSocket.off("card_rejected", handleCardRejected);
    };
  }, [
    fetchActiveRoom,
    activeRoom?.id,
    currentUserId,
    shareInfoWithPartner,
    refreshCardSendsOnly,
  ]);

  // ── Automatic Polling when Waiting for Partner ────────────────
  useEffect(() => {
    if (!activeRoom || activeRoom.status !== "WAITING") return;

    const pollInterval = setInterval(() => {
      fetchActiveRoom(true);
    }, 60000);

    return () => {
      clearInterval(pollInterval);
    };
  }, [activeRoom?.status, activeRoom?.id, fetchActiveRoom]);

  useEffect(() => {
    const subscription = AppState.addEventListener(
      "change",
      async (nextAppState) => {
        if (nextAppState === "active") {
          fetchActiveRoom(true);
          if (activeRoom?.code) {
            await GameSocket.initialize();
            GameSocket.joinRoom(activeRoom.code);
          }
        }
      },
    );

    return () => subscription.remove();
  }, [fetchActiveRoom, activeRoom?.code]);

  // ── Create Room Handler ────────────────────────────────
  const handleCreateRoom = async () => {
    try {
      setActionLoading(true);
      setActionError("");

      // Gate 30-Day Room behind VIP Membership (Always verify in real-time)
      if (selectedExpiry === '30_DAYS') {
        let isVip = false;
        try {
          const statusRes = await api.get('/store/purchase/status');
          if (statusRes.data?.data?.is_vip) {
            isVip = true;
          }
        } catch {}

        if (!isVip) {
          setActionLoading(false);
          await AsyncStorage.removeItem('@soulshuffle_vip_active');
          setPlansModalReason('room_30_days');
          setShowPlansModal(true);
          return;
        }
      }

      const room = await createRoom(selectedExpiry);
      setActiveRoom(room);
      setRoomModalVisible(false);
    } catch (err: any) {
      if (err.status === 402 || err.code === 'PAYMENT_REQUIRED' || err.response?.status === 402) {
        setPlansModalReason('room_30_days' as any);
        setShowPlansModal(true);
      } else {
        setActionError(
          err.response?.data?.message || err.message || "Failed to create room",
        );
      }
    } finally {
      setActionLoading(false);
    }
  };

  // ── Join Room Handler ───────────────────────────────
  const handleJoinRoom = async () => {
    if (!joinCode.trim()) {
      setActionError("Please enter a room code");
      return;
    }
    try {
      setActionLoading(true);
      setActionError("");
      const codeToSend = joinCode.trim().toUpperCase();
      const room = await joinRoom(codeToSend);
      setActiveRoom(room);
      if (room) {
        const sends = await fetchCardSends(room.id);
        const rawSends = sends?.sends || sends || [];
        setCardSends(rawSends.map(normalizeSendRecord).filter(Boolean));
      }
      setRoomModalVisible(false);
      setJoinCode("");
    } catch (err: any) {
      const status = err.response?.status;
      const serverMsg = err.response?.data?.message;

      // Give meaningful error messages based on HTTP status
      if (status === 401) {
        setActionError("Session expired. Please log out and log in again.");
      } else if (status === 404) {
        setActionError("Room not found. Check the code and try again.");
      } else if (status === 400) {
        setActionError(serverMsg || "Cannot join this room.");
      } else if (!status) {
        setActionError("Network error. Check your internet connection.");
      } else {
        setActionError(serverMsg || err.message || "Failed to join room");
      }
    } finally {
      setActionLoading(false);
    }
  };

  // ── Card Game Engine Handlers (Fast Local & Non-blocking Sync) ──
  const isActioningRef = useRef(false);


  const syncActionToHistoryCache = async (sendId: string, status: string) => {
    try {
      DeviceEventEmitter.emit('app:refreshHistory', { id: sendId, status });
      const roomId = activeRoom?.id;
      const keys = ['cachedRoomHistory'];
      if (roomId) keys.push(`cached_active_room_history_${roomId}`);
      const raw = await AsyncStorage.multiGet(keys);
      const updates: [string, string][] = [];
      raw.forEach(([k, val]) => {
        if (val) {
          try {
            const list = JSON.parse(val);
            if (Array.isArray(list)) {
              const updated = list.map((item: any) =>
                String(item.id) === String(sendId) ? { ...item, status } : item
              );
              updates.push([k, JSON.stringify(updated)]);
            }
          } catch {}
        }
      });
      if (updates.length > 0) {
        await AsyncStorage.multiSet(updates);
      }
    } catch {}
  };

  const handleAcceptCard = async (sendId: string) => {
    if (isActioningRef.current) return;
    isActioningRef.current = true;

    // Permanently dismiss so the popup never reopens
    setDismissedCardIds((prev) => [...prev, sendId]);
    setSelectedReceivedCard(null);
    setCardSends((prev) => {
      const updated = prev.map((s) => (s.id === sendId ? { ...s, status: "IN_PROGRESS" } : s));
      memoryDashboardCardSends = updated;
      AsyncStorage.setItem("cachedCardSends", JSON.stringify(updated)).catch(() => {});
      return updated;
    });
    syncActionToHistoryCache(sendId, "IN_PROGRESS");

    try {
      await acceptCardSend(sendId);
      refreshCardSendsOnly();
    } catch (e: any) {
      setCustomAlert({ visible: true, title: "Error", message: e.response?.data?.message || "Failed to accept card" });
      refreshCardSendsOnly();
    } finally {
      isActioningRef.current = false;
    }
  };

  const handleRejectCard = async (sendId: string, roomId: string) => {
    if (isActioningRef.current) return;
    isActioningRef.current = true;

    // Permanently dismiss so the popup never reopens
    setDismissedCardIds((prev) => [...prev, sendId]);
    setSelectedReceivedCard(null);
    setCardSends((prev) => {
      const updated = prev.map((s) => (s.id === sendId ? { ...s, status: "REJECTED" } : s));
      memoryDashboardCardSends = updated;
      AsyncStorage.setItem("cachedCardSends", JSON.stringify(updated)).catch(() => {});
      return updated;
    });
    syncActionToHistoryCache(sendId, "REJECTED");

    try {
      const targetRoomId = roomId || activeRoom?.id || "";
      await rejectCardSend(sendId, targetRoomId);
      if (activeRoom) {
        GameSocket.sendGameEvent(activeRoom.code, "CARD_REJECTED", { sendId });
      }
      refreshCardSendsOnly(targetRoomId);
    } catch (e: any) {
      setCustomAlert({ visible: true, title: "Error", message: e.response?.data?.message || "Failed to reject card" });
      refreshCardSendsOnly(roomId || activeRoom?.id);
    } finally {
      isActioningRef.current = false;
    }
  };

  const handleDeflectCard = async (sendId: string, deflectCardId?: string) => {
    if (deflectCardsCount <= 0 || deflectCards.length === 0) {
      setCustomAlert({ visible: true, title: "No Deflect Cards", message: "You do not have any deflect cards available." });
      return;
    }

    const deflectCardToUse = deflectCardId
      ? deflectCards.find((c) => c.id === deflectCardId)
      : deflectCards[0];
    if (!deflectCardToUse) return;

    // Permanently dismiss so the popup never reopens
    setDismissedCardIds((prev) => [...prev, sendId]);
    setSelectedReceivedCard(null);
    setShowDeflectDropdown(false);
    setCardSends((prev) => {
      const updated = prev.map((s) => (s.id === sendId ? { ...s, status: "DEFLECTED" } : s));
      memoryDashboardCardSends = updated;
      AsyncStorage.setItem("cachedCardSends", JSON.stringify(updated)).catch(() => {});
      return updated;
    });
    setDeflectCardsCount((prev) => Math.max(0, prev - 1));
    setDeflectCards((prev) => prev.filter((c) => c.id !== deflectCardToUse.id));
    syncActionToHistoryCache(sendId, "DEFLECTED");

    try {
      await deflectCardSend(sendId, deflectCardToUse.id);
      refreshCardSendsOnly();
    } catch (e: any) {
      setCustomAlert({ visible: true, title: "Error", message: e.response?.data?.message || "Failed to deflect card" });
      refreshCardSendsOnly();
    }
  };

  const handleCompleteCard = async (sendId: string) => {
    if (isActioningRef.current) return;
    isActioningRef.current = true;

    // Check the actual current status of the card from state
    const cardSend = cardSends.find((s) => s.id === sendId);
    const currentStatus = cardSend?.status;

    // Guard: cannot complete a card that's still SENT or not yet accepted
    if (currentStatus === 'SENT' || currentStatus === 'REJECTED' || currentStatus === 'COMPLETED' || currentStatus === 'EXPIRED') {
      isActioningRef.current = false;
      return;
    }

    try {
      // If card is ACCEPTED (not yet IN_PROGRESS), we must first move it to IN_PROGRESS
      if (currentStatus === 'ACCEPTED') {
        await acceptCardSend(sendId);
      }

      // Optimistic update
      setSelectedReceivedCard(null);
      setCardSends((prev) => {
        const updated = prev.map((s) => s.id === sendId ? { ...s, status: "COMPLETED" } : s);
        memoryDashboardCardSends = updated;
        AsyncStorage.setItem("cachedCardSends", JSON.stringify(updated)).catch(() => {});
        return updated;
      });
      syncActionToHistoryCache(sendId, "COMPLETED");

      await completeCardSend(sendId);
      setCustomAlert({ visible: true, title: "Challenge Completed! 🎉", message: "Well done! You have completed this dare." });
      refreshCardSendsOnly();
    } catch (e: any) {
      // Revert optimistic update on failure
      setCardSends((prev) => {
        const reverted = prev.map((s) => s.id === sendId ? { ...s, status: currentStatus || "IN_PROGRESS" } : s);
        memoryDashboardCardSends = reverted;
        AsyncStorage.setItem("cachedCardSends", JSON.stringify(reverted)).catch(() => {});
        return reverted;
      });
      syncActionToHistoryCache(sendId, currentStatus || "IN_PROGRESS");
      setCustomAlert({ visible: true, title: "Error", message: e.response?.data?.message || "Failed to complete card" });
      refreshCardSendsOnly();
    } finally {
      isActioningRef.current = false;
    }
  };

  const handleConfirmCompleteCard = async (sendId: string) => {
    // Optimistic update
    setCardSends((prev) =>
      prev.map((s) => (s.id === sendId ? { ...s, status: "COMPLETED" } : s)),
    );

    try {
      await confirmCardSend(sendId);
      setCustomAlert({ visible: true, title: "Challenge Confirmed!", message: "Thank you! You have confirmed the challenge completion." });
      refreshCardSendsOnly();
    } catch (e: any) {
      setCustomAlert({ visible: true, title: "Error", message: e.response?.data?.message || "Failed to confirm challenge" });
      refreshCardSendsOnly();
    }
  };

  // ── Copy Code to Clipboard ─────────────────────────────
  const handleCopyCode = async (code: string) => {
    try {
      await Clipboard.setStringAsync(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setCustomAlert({ visible: true, title: "Copied!", message: `Room code: ${code}` });
    }
  };

  // ── Leave Room (Dashboard) ─────────────────────────────
  const executeLeaveRoom = async () => {
    setIsLeavingRoom(true);
    try {
      const currentRoomId = activeRoom?.id;
      const currentRoomCode = activeRoom?.code;

      // Immediately leave socket room
      if (currentRoomCode) {
        GameSocket.leaveRoom(currentRoomCode);
      }

      // Optimistically update UI immediately so 'No Room' card appears right away
      setActiveRoom(null);
      setCardSends([]);
      setDeflectCardsCount(0);
      setDeflectCards([]);
      setLocalPendingChallenges([]);
      setRoomHistoryData([]);
      setPartnerName("Partner");
      setPartnerAvatar(ANIMATED_AVATARS[1].url);

      // Clear local VIP flags
      await AsyncStorage.removeItem('@soulshuffle_vip_active');
      await AsyncStorage.removeItem('@soulshuffle_vip_expires_at');
      await AsyncStorage.removeItem('@soulshuffle_unlocked_packs');
      await AsyncStorage.removeItem('@soulshuffle_last_unlocked_pack');
      await AsyncStorage.removeItem('@soulshuffle_dares_cache');

      DeviceEventEmitter.emit("app:clearRoom");

      // Thoroughly clear cache from storage
      if (currentRoomId) {
        await clearRoomCache(currentRoomId);
        await leaveRoom(currentRoomId);
      } else {
        await clearRoomCache();
      }

      // Delay refresh slightly to ensure backend is fully updated
      setTimeout(() => {
        DeviceEventEmitter.emit("app:refreshDashboard");
      }, 500);
    } catch (error) {
      console.error("API Error during leaveRoom:", error);
    } finally {
      setIsLeavingRoom(false);
      setRoomLoading(false);
    }
  };

  const handleLeaveRoom = () => {
    const is30DaysRoom = activeRoom?.expiry_type === '30_DAYS';

    if (is30DaysRoom) {
      // Step 1: First Serious Warning for 30-Day VIP Room
      setCustomAlert({
        visible: true,
        title: "⚠️ Leave your 30-day journey?",
        message: `Warning: This is a paid 30-day journey. If you disconnect or leave, your journey will end immediately and cannot be restored or refunded.\n\nTo start a new 30-day journey later, you will have to pay ${journeyPriceLabel} again.\n\nAre you sure you want to proceed?`,
        cancelText: "Keep My Journey",
        confirmText: "I Understand, Continue",
        onCancel: () => {},
        onConfirm: () => {
          // Step 2: Final Double Confirmation Modal
          setTimeout(() => {
            setCustomAlert({
              visible: true,
              title: "Final Confirmation: End Pass?",
              message: `This action is permanent and non-refundable. Your couple room will close and your ${journeyPriceLabel} pass will be permanently cancelled.\n\nDisconnect now?`,
              cancelText: "Cancel & Stay",
              confirmText: "Yes, Permanently Leave",
              onCancel: () => {},
              onConfirm: executeLeaveRoom,
            });
          }, 350);
        },
      });
      return;
    }

    // Normal Confirmation for 7-Day Free Room
    setCustomAlert({
      visible: true,
      title: "Leave Room",
      message: "Are you sure you want to leave this room? You will lose access to all current challenges.",
      cancelText: "Cancel",
      confirmText: "Leave",
      onCancel: () => {},
      onConfirm: executeLeaveRoom,
    });
  };

  // ── Open Modal ─────────────────────────────────────────
  const openRoomModal = (tab: "create" | "join") => {
    setRoomModalTab(tab);
    setActionError("");
    setJoinCode("");
    setRoomModalVisible(true);
  };

  const switchRoomModalTab = (tab: "create" | "join") => {
    setRoomModalTab(tab);
    setActionError("");
    setActionLoading(false);
    if (tab === "create") {
      setJoinCode("");
    }
  };

  const navigateTo = (path: string) => {
    try {
      const cleanPath = path.replace(/^\/\(tabs\)/, '');
      router.push((cleanPath || '/') as any);
    } catch (e) {
      console.warn('[Dashboard] navigateTo notice:', e);
    }
  };

  const formatRoomCodeForDisplay = (code: string | undefined | null) => {
    if (!code) return "";
    return code.replace(/^ELV-/i, "SSF-");
  };

  // ── Format Join Code Input (auto-inserts dash after 3 chars) ────
  const formatJoinCode = (text: string) => {
    // Strip everything except letters and digits
    const stripped = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
    // Auto-format as XXX-XXXXXX
    if (stripped.length <= 3) {
      setJoinCode(stripped);
    } else {
      setJoinCode(stripped.slice(0, 3) + "-" + stripped.slice(3, 9));
    }
  };

  // ── Expiry Label Helper ────────────────────────────────
  const expiryLabel = (type: ExpiryType) => {
    switch (type) {
      case "7_DAYS":
        return "7 Days (Free)";
      case "30_DAYS":
        return `30-day journey · ${journeyPriceLabel}`;
    }
  };

  // ── Safe Target Date Parser for older JSC engines ───────
  const getTargetDateStr = (card: any) => {
    if (!card) return "";
    try {
      if (card.status === "IN_PROGRESS") {
        if (card.completion_deadline)
          return new Date(card.completion_deadline).toISOString();
        if (card.accepted_at) {
          const d = new Date(card.accepted_at.replace(" ", "T"));
          return new Date(d.getTime() + 48 * 60 * 60 * 1000).toISOString();
        }
      } else if (card.status === "SENT") {
        if (card.respond_deadline)
          return new Date(card.respond_deadline).toISOString();
        const baseTime = card.created_at || card.sent_at;
        if (baseTime) {
          const d = new Date(baseTime.replace(" ", "T"));
          return new Date(d.getTime() + 24 * 60 * 60 * 1000).toISOString();
        }
      } else if (card.status === "WAITING") {
        if (card.penalty_deadline)
          return new Date(card.penalty_deadline).toISOString();
        const baseTime = card.created_at || card.sent_at;
        if (baseTime) {
          const d = new Date(baseTime.replace(" ", "T"));
          return new Date(d.getTime() + 48 * 60 * 60 * 1000).toISOString();
        }
      }
      return "";
    } catch (e) {
      return "";
    }
  };

  

  const roomDuration = activeRoom?.expiry_type === '30_DAYS' ? 30 : 7;
  const is7DayRoom = activeRoom?.expiry_type === '7_DAYS';
  const daysElapsed = activeRoom?.created_at
    ? Math.max(0, (Date.now() - new Date(activeRoom.created_at).getTime()) / (1000 * 60 * 60 * 24))
    : 0;
  const currentDay = Math.min(roomDuration, Math.max(1, Math.floor(daysElapsed) + 1));
  const actualPercent = Math.min(100, Math.round((currentDay / roomDuration) * 100));
  const progressPercent = Math.max(2, actualPercent); // so the bar is visible
  const isTimeExpired = activeRoom?.expires_at
    ? new Date(activeRoom.expires_at).getTime() <= Date.now()
    : false;
  const isPaidRoom = activeRoom?.expiry_type === '30_DAYS';
  const isPaidRoomEnded = isPaidRoom && (daysElapsed >= 30 || currentStreak >= 30 || activeRoom?.status === 'EXPIRED' || activeRoom?.status === 'COMPLETED' || isTimeExpired);
  const isPaidJourneyActive = isPaidRoom && !isPaidRoomEnded;
  const is7DayRoomEnded = is7DayRoom && (daysElapsed >= 6 || currentStreak >= 7 || currentStreak > 6 || activeRoom?.status === 'EXPIRED' || activeRoom?.status === 'COMPLETED' || isTimeExpired);

  // ── Auto-prompt Pricing Modal per Developer Guide conditions ──
  useEffect(() => {
    const checkJourneyEnds = async () => {
      if (hasAutoPromptedPlanModalRef.current || isPaidJourneyActive) return;

      // Variant 1: Free 7-day game ends (once per free game)
      if (is7DayRoomEnded && activeRoom?.id) {
        const alreadyPrompted = await AsyncStorage.getItem(`hasPrompted7DayEnd_${activeRoom.id}`);
        if (!alreadyPrompted) {
          hasAutoPromptedPlanModalRef.current = true;
          await AsyncStorage.setItem(`hasPrompted7DayEnd_${activeRoom.id}`, "true");
          setPlansModalReason('free_ended');
          setShowPlansModal(true);
          return;
        }
      }

      // Variant 4: Paid 30-day journey ends & autopay is off (once per journey)
      if (isPaidRoomEnded && activeRoom?.id) {
        const alreadyPromptedPaid = await AsyncStorage.getItem(`hasPrompted30DayEnd_${activeRoom.id}`);
        if (!alreadyPromptedPaid) {
          let autopayOn = false;
          try {
            const statusRes = await api.get('/store/purchase/status');
            autopayOn = Boolean(statusRes.data?.data?.autopay_enabled || statusRes.data?.data?.will_renew);
          } catch {}
          if (!autopayOn) {
            hasAutoPromptedPlanModalRef.current = true;
            await AsyncStorage.setItem(`hasPrompted30DayEnd_${activeRoom.id}`, "true");
            setPlansModalReason('paid_ended');
            setShowPlansModal(true);
            return;
          }
        }
      }

      // Room became null after ending on server
      if (!activeRoom) {
        const savedExpiry = await AsyncStorage.getItem("lastRoomExpiryType");
        const savedRoomId = await AsyncStorage.getItem("lastRoomId");
        if (savedExpiry === '7_DAYS' && savedRoomId) {
          const alreadyPrompted = await AsyncStorage.getItem(`hasPrompted7DayEnd_${savedRoomId}`);
          if (!alreadyPrompted) {
            hasAutoPromptedPlanModalRef.current = true;
            await AsyncStorage.setItem(`hasPrompted7DayEnd_${savedRoomId}`, "true");
            setPlansModalReason('free_ended');
            setShowPlansModal(true);
          }
        } else if (savedExpiry === '30_DAYS' && savedRoomId) {
          const alreadyPromptedPaid = await AsyncStorage.getItem(`hasPrompted30DayEnd_${savedRoomId}`);
          if (!alreadyPromptedPaid) {
            let autopayOn = false;
            try {
              const statusRes = await api.get('/store/purchase/status');
              autopayOn = Boolean(statusRes.data?.data?.autopay_enabled || statusRes.data?.data?.will_renew);
            } catch {}
            if (!autopayOn) {
              hasAutoPromptedPlanModalRef.current = true;
              await AsyncStorage.setItem(`hasPrompted30DayEnd_${savedRoomId}`, "true");
              setPlansModalReason('paid_ended');
              setShowPlansModal(true);
            }
          }
        }
      }
    };

    checkJourneyEnds();
  }, [is7DayRoomEnded, isPaidRoomEnded, isPaidJourneyActive, activeRoom?.id, activeRoom]);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('app:showPlansModal', (payload?: any) => {
      if (payload?.reason) setPlansModalReason(payload.reason);
      setShowPlansModal(true);
    });
    const roomSub = DeviceEventEmitter.addListener('app:roomUpdated', (newRoom?: Room | null) => {
      if (newRoom) {
        setActiveRoom(newRoom);
        setRoomModalVisible(false);
        setSelectedExpiry('30_DAYS');
      } else {
        fetchActiveRoom();
      }
    });
    return () => {
      sub.remove();
      roomSub.remove();
    };
  }, [fetchActiveRoom]);


  return (
    <ErrorBoundary>
      <SafeAreaView
        style={{ flex: 1, backgroundColor: isDark ? '#0e0609' : '#FFFFFF' }}
        edges={["top", "left", "right"]}
      >
        {/* Status bar configuration */}
        <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />

        {/* ═══════════════════════════════════════════════════════
          ROOM CREATE / JOIN OVERLAY
          ═══════════════════════════════════════════════════════ */}
        <Modal
          visible={roomModalVisible}
          transparent={true}
          animationType="slide"
          onRequestClose={() => setRoomModalVisible(false)}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={{ flex: 1, justifyContent: "flex-end" }}
          >
            {/* Backdrop */}
            <TouchableOpacity
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
              }}
              className="bg-black/40 dark:bg-black/60"
              activeOpacity={1}
              onPress={() => setRoomModalVisible(false)}
            />

            {/* Bottom Sheet */}

            <ScrollView
              bounces={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{
                flexGrow: 1,
                justifyContent: "flex-end",
              }}
              style={{ zIndex: 201 }}
            >
              <TouchableOpacity
                style={{ flex: 1 }}
                activeOpacity={1}
                onPress={() => setRoomModalVisible(false)}
              />
              <View className="bg-[#fff8f7] dark:bg-[#180D10] rounded-t-[36px] pt-4 pb-10 px-6 border-t border-[#ffeceb] dark:border-rose-950/20">
                {/* Handle Bar */}
                <View className="w-10 h-1 bg-slate-300 dark:bg-slate-700 rounded-full self-center mb-6" />

                <View className="flex-row bg-[#f5eeed] dark:bg-rose-950/40 rounded-2xl p-1.5 mb-7">
                  <TouchableOpacity
                    style={{
                      flex: 1,
                      paddingVertical: 14,
                      borderRadius: 12,
                      alignItems: 'center',
                      backgroundColor: roomModalTab === "create" ? (isDark ? '#271318' : '#ffffff') : 'transparent',
                      elevation: roomModalTab === "create" ? 1 : 0,
                    }}
                    onPress={() => switchRoomModalTab("create")}
                  >
                    <Text
                      style={{
                        fontWeight: '700',
                        fontSize: 14,
                        color: roomModalTab === "create" ? (isDark ? '#ffffff' : '#af2c3b') : (isDark ? '#94a3b8' : '#94a3b8')
                      }}
                    >
                      Create Room
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{
                      flex: 1,
                      paddingVertical: 14,
                      borderRadius: 12,
                      alignItems: 'center',
                      backgroundColor: roomModalTab === "join" ? (isDark ? '#271318' : '#ffffff') : 'transparent',
                      elevation: roomModalTab === "join" ? 1 : 0,
                    }}
                    onPress={() => switchRoomModalTab("join")}
                  >
                    <Text
                      style={{
                        fontWeight: '700',
                        fontSize: 14,
                        color: roomModalTab === "join" ? (isDark ? '#ffffff' : '#af2c3b') : (isDark ? '#94a3b8' : '#94a3b8')
                      }}
                    >
                      Join Room
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* ── CREATE TAB ─────────────────────────────── */}
                {roomModalTab === "create" && (
                  <View>
                    <Text className="text-xl font-black text-slate-900 dark:text-white tracking-tight mb-2">
                      Create a Love Room
                    </Text>
                    <Text className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-6 leading-5">
                      Start a private room and share the code with your partner
                      to connect.
                    </Text>

                    {/* Expiry Selection */}
                    <Text className="text-[10px] font-bold text-slate-400 dark:text-slate-500 tracking-widest uppercase mb-3">
                      Room Duration
                    </Text>
                    <View className="flex-row gap-3 mb-8">
                      {(["7_DAYS", "30_DAYS"] as ExpiryType[]).map(
                        (type) => (
                          <TouchableOpacity
                            key={type}
                            className={`flex-1 py-4 rounded-2xl items-center border-2 ${
                              selectedExpiry === type
                                ? "bg-[#af2c3b] border-[#af2c3b] dark:bg-rose-500 dark:border-rose-500"
                                : "bg-white border-slate-100 dark:bg-[#271318] dark:border-rose-950/40"
                            }`}
                            onPress={async () => {
                              setSelectedExpiry(type);
                              if (type === '30_DAYS') {
                                try {
                                  const res = await api.get('/store/purchase/status');
                                  if (!res.data?.data?.is_vip) {
                                    setPlansModalReason('room_30_days');
                                    setShowPlansModal(true);
                                  }
                                } catch {}
                              }
                            }}
                          >
                            <Text
                              className={`font-bold text-[13px] ${selectedExpiry === type ? (isDark ? "text-white" : "text-white") : "text-slate-700 dark:text-slate-100"}`}
                            >
                              {expiryLabel(type)}
                            </Text>
                          </TouchableOpacity>
                        ),
                      )}
                    </View>

                    {/* Error */}
                    {actionError ? (
                      <View className="bg-red-50 dark:bg-red-950/20 rounded-2xl p-4 mb-4 flex-row items-center">
                        <Ionicons
                          name="alert-circle"
                          size={18}
                          color="#dc2626"
                        />
                        <Text className="text-red-600 dark:text-red-400 font-semibold text-[13px] ml-2 flex-1">
                          {actionError}
                        </Text>
                      </View>
                    ) : null}

                    <TouchableOpacity
                      className="bg-[#af2c3b] dark:bg-rose-600 rounded-full py-[18px] items-center shadow-lg dark:shadow-none flex-row justify-center"
                      activeOpacity={0.8}
                      onPress={handleCreateRoom}
                      disabled={actionLoading}
                    >
                      {actionLoading ? (
                        <ActivityIndicator color="#fff" size="small" />
                      ) : (
                        <>
                          <Ionicons name="add-circle" size={20} color="white" />
                          <Text className="text-white font-bold text-[15px] ml-2">
                            Create Room
                          </Text>
                        </>
                      )}
                    </TouchableOpacity>
                  </View>
                )}

                {/* ── JOIN TAB ───────────────────────────────── */}
                {roomModalTab === "join" && (
                  <View>
                    <Text className="text-xl font-black text-slate-900 dark:text-white tracking-tight mb-2">
                      Join Your Partner
                    </Text>
                    <Text className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-6 leading-5">
                      Enter the room code your partner shared with you.
                    </Text>

                    {/* Code Input */}
                    <View className="bg-white dark:bg-[#271318] rounded-2xl border-2 border-slate-100 dark:border-rose-950/40 px-5 py-1 mb-4">
                      <TextInput
                        placeholder="SSF-A9B3C1"
                        placeholderTextColor={
                          isDark ? "rgba(255, 255, 255, 0.2)" : "#cbd5e1"
                        }
                        value={joinCode}
                        onChangeText={formatJoinCode}
                        className="text-center text-2xl font-black text-slate-900 dark:text-white py-4"
                        style={{ letterSpacing: 8 }}
                        maxLength={10}
                        autoCapitalize="characters"
                        keyboardType="default"
                        returnKeyType="done"
                        onSubmitEditing={Keyboard.dismiss}
                        autoCorrect={false}
                        autoFocus={roomModalTab === "join"}
                      />
                    </View>

                    {/* Error */}
                    {actionError ? (
                      <View className="bg-red-50 dark:bg-red-950/20 rounded-2xl p-4 mb-4 flex-row items-center">
                        <Ionicons
                          name="alert-circle"
                          size={18}
                          color="#dc2626"
                        />
                        <Text className="text-red-600 dark:text-red-400 font-semibold text-[13px] ml-2 flex-1">
                          {actionError}
                        </Text>
                      </View>
                    ) : null}

                    <TouchableOpacity
                      className={`rounded-full py-[18px] items-center flex-row justify-center mt-2 ${
                        joinCode.trim().length >= 5
                          ? "bg-[#0d5f5a] dark:bg-teal-600"
                          : "bg-slate-300 dark:bg-slate-800"
                      }`}
                      style={{ elevation: 2 }}
                      activeOpacity={0.8}
                      onPress={handleJoinRoom}
                      disabled={actionLoading || joinCode.trim().length < 5}
                    >
                      {actionLoading ? (
                        <ActivityIndicator color="#fff" size="small" />
                      ) : (
                        <>
                          <Ionicons name="enter" size={20} color="white" />
                          <Text className="text-white font-bold text-[15px] ml-2">
                            Join Room
                          </Text>
                        </>
                      )}
                    </TouchableOpacity>
                  </View>
                )}

                {/* Cancel */}
                <TouchableOpacity
                  className="mt-4 py-3 items-center"
                  onPress={() => {
                    setRoomModalVisible(false);
                    Keyboard.dismiss();
                  }}
                >
                  <Text className="text-slate-400 dark:text-slate-500 font-bold text-[14px]">
                    Cancel
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </Modal>

        {/* ── 1. Top Header (Unified/Sticky) ── */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 24, paddingTop: 20, paddingBottom: 12, backgroundColor: isDark ? '#0e0609' : '#FFFFFF', zIndex: 10 }}>
          <TouchableOpacity onPress={openSidebar} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="menu-outline" size={28} color={isDark ? "#ffffff" : "#0e0609"} />
          </TouchableOpacity>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', position: 'absolute', left: 0, right: 0, zIndex: -1 }} pointerEvents="none">
            <Ionicons name="infinite" size={24} color="#ff2d55" style={{ transform: [{ rotate: '-15deg' }] }} />
            <Text style={{ color: '#ff2d55', fontWeight: '900', fontSize: 20, letterSpacing: -0.5, marginLeft: 4 }}>SoulShuffle</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <TouchableOpacity onPress={() => navigateTo("/notifications")} style={{ position: "relative" }} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="notifications-outline" size={24} color={isDark ? "#ffffff" : "#0e0609"} />
              {unreadCount > 0 && (
                <View style={{ position: "absolute", top: 0, right: 2, width: 8, height: 8, borderRadius: 4, backgroundColor: "#ff2d55", borderWidth: 1.5, borderColor: isDark ? "#0e0609" : "#FFFFFF" }} />
              )}
            </TouchableOpacity>
            <TouchableOpacity onPress={() => navigateTo("/profile")}>
              <AvatarImage
                url={userAvatar}
                style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 1.5, borderColor: "#ff2d55" }}
              />
            </TouchableOpacity>
          </View>
        </View>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 110 }}
          style={{ flex: 1, backgroundColor: isDark ? "#0e0609" : "#FFFFFF" }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor="#ff2d55"
              colors={["#ff2d55"]}
            />
          }
        >
              {/* Header / Greeting */}
              <View className="px-5 mt-6 mb-4 flex-row justify-between items-end">
                <View style={{ flex: 1, marginRight: 16, overflow: "hidden" }}>
                  <Text className="text-slate-500 dark:text-gray-400 text-sm font-medium mb-1">
                      {greetingText}
                    </Text>
                  <Text className="text-slate-900 dark:text-white" style={{ fontSize: 24, fontWeight: "900", letterSpacing: -0.5 }} numberOfLines={1} ellipsizeMode="tail">
                    {userName}{activeRoom && partnerName && partnerName !== "Partner" ? ` & ${partnerName}` : ''} 💕
                  </Text>
                </View>
                
              </View>

                


              {/* Today's Dare (Hero) */}
              <View className="px-5 mb-8">
                <View className="w-full h-64 rounded-[32px] overflow-hidden relative bg-[#1a0c10] border border-rose-950/30">
                  <HomeHeroSlider />
                  
                  <View className="absolute bottom-5 left-5 right-5 flex-row justify-between items-end">
                    <TouchableOpacity 
                      style={{ backgroundColor: '#FF3B6E', paddingHorizontal: 20, paddingVertical: 12, borderRadius: 24, flexDirection: 'row', alignItems: 'center' }}
                      onPress={() => navigateTo('/dares')}
                    >
                      <Text style={{ color: 'white', fontWeight: 'bold', fontSize: 14, marginRight: 8 }}>Start Dare</Text>
                      <Ionicons name="arrow-forward" size={16} color="white" />
                    </TouchableOpacity>
                    <View style={{ alignItems: 'flex-end', justifyContent: 'flex-end', paddingBottom: 4 }}>
                      <Text style={{ fontFamily: Platform.OS === 'ios' ? 'Snell Roundhand' : 'cursive', color: '#FFFFFF', fontSize: 18, fontStyle: 'italic', textShadowColor: 'rgba(0,0,0,0.75)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4, marginBottom: 2 }}>Small dares</Text>
                      <Text style={{ fontFamily: Platform.OS === 'ios' ? 'Snell Roundhand' : 'cursive', color: '#FF7AA2', fontSize: 14, fontStyle: 'italic', textShadowColor: 'rgba(0,0,0,0.75)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 }}>Big connections ♡</Text>
                    </View>
                  </View>
                </View>
              </View>

              {/* Continue Together / Couple Room Connect */}
              {roomLoading && !activeRoom ? (
                <HomeRoomSkeleton isDark={isDark} />
              ) : !activeRoom ? (
                <View className="px-5 mb-8">
                  <View className="bg-white dark:bg-[#241318] p-6 rounded-[32px] border border-rose-100 dark:border-rose-950/30 shadow-sm overflow-hidden relative">
                    <View className="absolute -top-10 -right-10 w-40 h-40 rounded-full bg-rose-900/10" />
                    <View className="absolute -bottom-8 -left-8 w-24 h-24 rounded-full bg-rose-900/10" />
                    
                    <View className="flex-row items-center mb-5">
                      <View className="bg-[#381a24] w-10 h-10 rounded-full items-center justify-center mr-3">
                        <Ionicons name="people" size={20} color="#fb7185" />
                      </View>
                      <Text className="text-[#fb7185] text-[11px] font-black tracking-widest uppercase">
                        COUPLE ROOM
                      </Text>
                    </View>

                    <Text className="text-slate-900 dark:text-white text-[26px] font-black leading-tight tracking-tight mb-2">
                      Connect with Your Partner
                    </Text>
                    <Text className="text-slate-500 dark:text-slate-400 text-[13px] font-medium leading-5 mb-6">
                      Create or join a private room to start playing together.
                    </Text>

                    <View className="flex-row gap-3">
                      <TouchableOpacity 
                        className="flex-1 bg-[#e11d48] py-4 rounded-2xl flex-row items-center justify-center"
                        onPress={() => openRoomModal('create')}
                      >
                        <Ionicons name="add-circle" size={18} color="white" />
                        <Text className="text-white font-bold text-[14px] ml-1.5 tracking-wide">Create</Text>
                      </TouchableOpacity>
                      
                      <TouchableOpacity 
                        className="flex-1 bg-[#0d9488] py-4 rounded-2xl flex-row items-center justify-center"
                        onPress={() => openRoomModal('join')}
                      >
                        <Ionicons name="log-in" size={18} color="white" />
                        <Text className="text-white font-bold text-[14px] ml-1.5 tracking-wide">Join</Text>
                      </TouchableOpacity>
                    </View>

                    {!isPaidJourneyActive && lastRoomExpiryType === '7_DAYS' && (
                      <TouchableOpacity
                        onPress={() => {
                          setPlansModalReason('home_banner');
                          setShowPlansModal(true);
                        }}
                        activeOpacity={0.85}
                        style={{
                          marginTop: 14,
                          padding: 12,
                          borderRadius: 16,
                          backgroundColor: isDark ? 'rgba(255,41,109,0.12)' : '#FFE4E6',
                          borderWidth: 1.5,
                          borderColor: '#FF296D',
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                          <Ionicons name="sparkles" size={18} color="#FF296D" />
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontSize: 12, fontWeight: '800', color: isDark ? '#FFF' : '#111' }}>
                              Start your 30-day journey
                            </Text>
                            <Text style={{ fontSize: 10, fontWeight: '500', color: isDark ? '#FFA3BF' : '#be123c' }}>
                              Pick up where you left off with fresh cards
                            </Text>
                          </View>
                        </View>
                        <View style={{ backgroundColor: '#FF296D', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 }}>
                          <Text style={{ color: '#FFF', fontSize: 10, fontWeight: '800' }}>Continue</Text>
                        </View>
                      </TouchableOpacity>
                    )}

                    <TouchableOpacity
                      onPress={() => navigateTo('/welcome-guide?from=home')}
                      activeOpacity={0.8}
                      style={{
                        marginTop: 16,
                        marginBottom: 6,
                        marginHorizontal: 4,
                        paddingVertical: 12,
                        paddingLeft: 34,
                        paddingRight: 34,
                        borderRadius: 9999,
                        backgroundColor: isDark ? 'rgba(255,41,109,0.08)' : 'rgba(255,41,109,0.05)',
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8,
                        borderWidth: 1,
                        borderColor: isDark ? 'rgba(255,41,109,0.25)' : 'rgba(255,41,109,0.15)',
                      }}
                    >
                      <Ionicons name="sparkles" size={14} color="#FF296D" />
                      <Text 
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.8}
                        style={{ fontSize: 12, fontWeight: '700', color: '#FF296D', textAlign: 'center', flexShrink: 1 }}
                      >
                        New to SoulShuffle? View the Welcome Guide
                      </Text>
                      <Ionicons name="arrow-forward" size={12} color="#FF296D" />
                    </TouchableOpacity>
                  </View>
                </View>
              ) : activeRoom.status === 'WAITING' ? (
                <View className="px-5 mb-8">
                  <View className="bg-white dark:bg-[#1a0c10] rounded-[32px] p-6 border border-rose-100 dark:border-rose-950/40 relative overflow-hidden">
                    <View className="absolute -top-4 -right-4 opacity-10">
                      <Ionicons name="time" size={100} color="#f43f5e" />
                    </View>
                    <Text className="text-xl font-black text-slate-900 dark:text-white tracking-tight mb-2">
                      Waiting for Partner...
                    </Text>
                    <Text className="text-sm font-medium text-slate-500 dark:text-slate-400 mb-6 leading-5">
                      Share the room code below with your partner so they can join your Love Room.
                    </Text>

                    <Text className="text-[10px] font-bold text-slate-500 tracking-widest uppercase mb-1.5">
                      Room Code
                    </Text>
                    <View className="flex-row items-center justify-between mb-6 bg-[#200e14] p-4 rounded-xl border border-rose-950/20">
                      <Text className="text-2xl font-black text-rose-400 tracking-widest">{activeRoom.code}</Text>
                      <TouchableOpacity onPress={async () => {
                        if (activeRoom?.code) {
                          await Clipboard.setStringAsync(activeRoom.code);
                          setCustomAlert({ visible: true, title: "Copied!", message: "Room code copied to clipboard." });
                        }
                      }} className="bg-rose-900/40 px-4 py-2 rounded-full flex-row items-center">
                        <Ionicons name="copy-outline" size={16} color="#fda4af" />
                        <Text className="text-sm font-bold text-rose-300 ml-1.5">Copy</Text>
                      </TouchableOpacity>
                    </View>

                    <TouchableOpacity onPress={handleLeaveRoom} className="py-4 flex-row items-center justify-center border-2 border-red-900/30 rounded-xl bg-red-950/10">
                      <Ionicons name="log-out-outline" size={18} color="#ef4444" />
                      <Text className="text-sm font-bold text-red-500 ml-2">Cancel / Leave Room</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <View className="px-5 mb-8">
                {!isPaidJourneyActive && is7DayRoomEnded && (
                  <TouchableOpacity
                    onPress={() => {
                      setPlansModalReason('home_banner');
                      setShowPlansModal(true);
                    }}
                    activeOpacity={0.85}
                    style={{
                      marginBottom: 14,
                      padding: 14,
                      borderRadius: 18,
                      backgroundColor: isDark ? 'rgba(255,41,109,0.12)' : '#FFE4E6',
                      borderWidth: 1.5,
                      borderColor: '#FF296D',
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                      <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: '#FF296D', alignItems: 'center', justifyContent: 'center' }}>
                        <Ionicons name="sparkles" size={17} color="#FFF" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 13, fontWeight: '800', color: isDark ? '#FFF' : '#111' }}>
                          Your free game is done
                        </Text>
                        <Text style={{ fontSize: 11, fontWeight: '500', color: isDark ? '#FFA3BF' : '#be123c', marginTop: 1 }}>
                          Start your 30-day journey: more cards, more moments.
                        </Text>
                      </View>
                    </View>
                    <View style={{ backgroundColor: '#FF296D', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10 }}>
                      <Text style={{ color: '#FFF', fontSize: 11, fontWeight: '800' }}>See journey</Text>
                    </View>
                  </TouchableOpacity>
                )}
                <View className="flex-row items-center justify-between mb-4">
                  <Text className="text-slate-900 dark:text-white text-lg font-bold">Continue Together</Text>
                  <TouchableOpacity className="flex-row items-center" onPress={() => navigateTo("/dares")}>
                    <Text className="text-[#ff2d55] text-[13px] font-bold mr-1">See all</Text>
                    <Ionicons name="chevron-forward" size={12} color="#ff2d55" />
                  </TouchableOpacity>
                </View>
                
                <View className="bg-white dark:bg-[#180d12] p-4 rounded-3xl flex-row items-center border border-rose-50 dark:border-rose-950/30 shadow-sm">
                  <Image source={require('@/assets/images/couple_cafe_morning.jpg')} style={{ width: 60, height: 60, borderRadius: 16 }} />
                  <View className="flex-1 ml-4 justify-center">
                    <Text className="text-slate-900 dark:text-white font-bold text-[14px] mb-1" numberOfLines={1}>{roomDuration}-Day Connection Journey</Text>
                    <Text className="text-slate-500 dark:text-gray-400 text-[11px] mb-2">Day {currentDay} of {roomDuration}</Text>
                    <View className="flex-row items-center w-full">
                      <View className="flex-1 h-1.5 bg-rose-100 dark:bg-[#2a1720] rounded-full overflow-hidden flex-row">
                        <View className="h-full bg-[#ff2d55]" style={{ width: `${progressPercent}%` }} />
                      </View>
                      <Text className="text-slate-500 dark:text-gray-400 text-[10px] ml-2">{actualPercent}%</Text>
                    </View>
                  </View>
                  <TouchableOpacity onPress={() => navigateTo("/dares")} className="bg-[#111111] dark:bg-[#3b1723] px-4 py-2.5 rounded-full flex-row items-center ml-2">
                    <Text className="text-white font-bold text-[12px] mr-1.5">Continue</Text>
                    <Ionicons name="arrow-forward" size={12} color="white" />
                  </TouchableOpacity>
                </View>
              </View>
              )}
                              <PendingDaresCarousel 
                                pendingChallenges={pendingChallenges} 
                                currentUserId={currentUserId} 
                                onPressCard={(send: any) => { 
                                  if (send.status === "IN_PROGRESS" || send.status === "ACCEPTED") { 
                                    handleCompleteCard(send.id); 
                                  } else { 
                                    const isSentByMe = currentUserId ? send.sender_id === currentUserId : false;
                                    if (!isSentByMe) {
                                      setSelectedReceivedCard(send); 
                                    }
                                  } 
                                }} 
                              />
                {/* Recent Moments */}
              {roomLoading && (!cardSends || cardSends.length === 0) ? (
                <HomeMomentsSkeleton isDark={isDark} />
              ) : cardSends && cardSends.length > 0 ? (
                <View className="mb-8">
                  <View className="flex-row items-center justify-between px-5 mb-4">
                    <Text className="text-slate-900 dark:text-white text-lg font-bold">Recent Moments</Text>
                    <TouchableOpacity className="flex-row items-center" onPress={() => navigateTo('/history')}>
                      <Text className="text-[#ff2d55] text-[13px] font-bold mr-1">See all</Text>
                      <Ionicons name="chevron-forward" size={12} color="#ff2d55" />
                    </TouchableOpacity>
                  </View>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}>
                    {cardSends
                      .filter((send: any, index: number, self: any[]) => {
                        const sendCardId = send.card_id || send.card?.id || send.cards?.id;
                        const sendTitle = send.title || send.card?.title || send.cards?.name;
                        return index === self.findIndex((s: any) => {
                          const sCardId = s.card_id || s.card?.id || s.cards?.id;
                          const sTitle = s.title || s.card?.title || s.cards?.name;
                          if (send.id && s.id && send.id === s.id) return true;
                          if (sendCardId && sCardId && sendCardId === sCardId) return true;
                          if (sendTitle && sTitle && sendTitle === sTitle && sendTitle !== 'Dare') return true;
                          return false;
                        });
                      })
                      .slice(0, 5)
                      .map((send: any) => {
                      const isSentByMe = send.sender_id === currentUserId;
                      const partnerFirstName = partnerName.split(' ')[0] || 'Partner';
                      const rawStatus = (send.status || '').toUpperCase();

                      let badgeText = isSentByMe ? `SENT TO ${partnerFirstName.toUpperCase()}` : 'RECEIVED';
                      let badgeColor = isSentByMe ? 'rgba(59, 130, 246, 0.95)' : 'rgba(16, 185, 129, 0.95)';
                      let badgeIcon: any = isSentByMe ? 'paper-plane' : 'mail';

                      if (rawStatus === 'COMPLETED' || rawStatus === 'CONFIRMED') {
                        badgeText = 'COMPLETED';
                        badgeColor = 'rgba(16, 185, 129, 0.95)';
                        badgeIcon = 'checkmark-circle';
                      } else if (rawStatus === 'COMPLETED_BY_RECEIVER') {
                        badgeText = isSentByMe ? 'NEEDS CONFIRM' : 'DONE';
                        badgeColor = 'rgba(139, 92, 246, 0.95)';
                        badgeIcon = 'checkbox';
                      } else if (rawStatus === 'ACCEPTED' || rawStatus === 'ACTIVE' || rawStatus === 'IN_PROGRESS') {
                        badgeText = 'ACCEPTED';
                        badgeColor = 'rgba(245, 158, 11, 0.95)';
                        badgeIcon = 'flame';
                      } else if (rawStatus === 'DEFLECTED') {
                        badgeText = 'DEFLECTED';
                        badgeColor = 'rgba(99, 102, 241, 0.95)';
                        badgeIcon = 'shield-checkmark';
                      } else if (rawStatus === 'REJECTED' || rawStatus === 'DECLINED') {
                        badgeText = 'REJECTED';
                        badgeColor = 'rgba(239, 68, 68, 0.95)';
                        badgeIcon = 'close-circle';
                      } else if (rawStatus === 'EXPIRED') {
                        badgeText = 'EXPIRED';
                        badgeColor = 'rgba(107, 114, 128, 0.95)';
                        badgeIcon = 'time';
                      }

                      return (
                      <TouchableOpacity 
                        key={send.id} 
                        onPress={() => navigateTo('/history')} 
                        activeOpacity={0.85} 
                        style={{ width: 130, height: 180, borderRadius: 24, overflow: 'hidden' }}
                      >
                        <Image source={getCardImage(send)} style={{ width: '100%', height: '100%' }} />
                        <View className="absolute inset-0 bg-black/20" />
                        <View className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/80 to-transparent" />
                        
                        {/* Actual Status Badge */}
                        <View style={{ 
                          position: 'absolute', 
                          top: 8, 
                          right: 8, 
                          zIndex: 10, 
                          backgroundColor: badgeColor, 
                          paddingHorizontal: 7, 
                          paddingVertical: 3.5, 
                          borderRadius: 8,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 3,
                          shadowColor: '#000',
                          shadowOffset: { width: 0, height: 2 },
                          shadowOpacity: 0.25,
                          shadowRadius: 4,
                          elevation: 3
                        }}>
                          <Ionicons name={badgeIcon} size={9} color="white" />
                          <Text style={{ color: 'white', fontSize: 8, fontWeight: '900', letterSpacing: 0.5 }}>{badgeText}</Text>
                        </View>

                        <View className="absolute bottom-3 left-3 right-3">
                          <Text className="text-white font-bold text-[13px]" numberOfLines={1}>{send.title || send.card?.title || 'Challenge'}</Text>
                          <Text className="text-gray-300 text-[10px] mt-0.5">
                            {new Date(send.created_at).toLocaleDateString()}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    )})}
                  </ScrollView>
                </View>
              ) : null}

              {/* Picked for You 💕 — Dynamic from user's deck */}
              {roomLoading && (!deckCards || deckCards.length === 0) ? (
                <HomePickedSkeleton isDark={isDark} />
              ) : (() => {
                // Pick top 1 card per category, max 3 categories
                const seen = new Set<string>();
                const pickedCards: any[] = [];
                for (const card of deckCards) {
                  const cat = (card.card_categories?.name || card.category || card.card_name || 'GENERAL').toUpperCase();
                  if (!seen.has(cat) && pickedCards.length < 3) {
                    seen.add(cat);
                    pickedCards.push({ ...card, _cat: cat });
                  }
                }
                if (pickedCards.length === 0) return null;

                const catColors: Record<string, string> = {
                  ROMANCE: '#ff2d55', ROMANTIC: '#ff2d55',
                  SPICY: '#D90429',
                  DEEP: '#2563eb',
                  FUN: '#9333ea', FUNNY: '#9333ea',
                  COZY: '#f59e0b',
                };
                const getCatColor = (cat: string) => {
                  for (const key of Object.keys(catColors)) {
                    if (cat.includes(key)) return catColors[key];
                  }
                  return '#6366f1';
                };

                return (
                  <View className="mb-4">
                    <View className="flex-row items-center justify-between px-5 mb-4">
                      <Text className="text-slate-900 dark:text-white text-lg font-bold">Picked for You 💕</Text>
                      <TouchableOpacity className="flex-row items-center" onPress={() => navigateTo("/dares")}>
                        <Text className="text-[#ff2d55] text-[13px] font-bold mr-1">See all</Text>
                        <Ionicons name="chevron-forward" size={12} color="#ff2d55" />
                      </TouchableOpacity>
                    </View>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, gap: 16 }}>
                      {pickedCards.map((card, idx) => {
                        const title = card.card_name || card.name || card.title || 'Unknown Dare';
                        const cat = card._cat;
                        const color = getCatColor(cat);
                        const imgUri = card.image_url || card.card?.image_url || card.category_image || card.card?.category_image || card.card_categories?.icon_url || card.card_categories?.image_url || card.card?.card_categories?.icon_url || card.card?.card_categories?.image_url;
                        return (
                          <TouchableOpacity
                            key={card.id || idx}
                            style={{ width: 160, height: 220, borderRadius: 24, overflow: 'hidden' }}
                            activeOpacity={0.85}
                            onPress={() => {
                              // Navigate to Dares tab, then emit event to open this card
                              navigateTo("/dares");
                              setTimeout(() => {
                                DeviceEventEmitter.emit('openDareCard', { cardId: card.id || card.deck_card_id });
                              }, 400);
                            }}
                          >
                            <Image source={getCardImage(card)} style={{ width: '100%', height: '100%' }} />
                            <View className="absolute inset-0 bg-black/30" />
                            <View className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />
                            <View style={{ position: 'absolute', top: 12, left: 12, backgroundColor: color, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }}>
                              <Text style={{ color: 'white', fontWeight: '800', fontSize: 9, letterSpacing: 1 }}>{cat}</Text>
                            </View>
                            <View className="absolute bottom-4 left-4 right-4">
                              <Text className="text-white font-bold text-[15px] leading-tight" numberOfLines={2}>{title}</Text>
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  </View>
                );
              })()}

        </ScrollView>

        {/* FULL-SCREEN LOADING SPINNER */}
        {isLeavingRoom && (
          <View
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              zIndex: 9999,
            }}
            className="bg-[#180D10]/90 items-center justify-center"
          >
            <View className="bg-[#241117] p-8 rounded-[32px] items-center border border-rose-950/40 shadow-rose-900/20">
              <ActivityIndicator size="large" color="#e11d48" />
              <Text className="text-white font-bold mt-6 text-lg tracking-wide">
                Leaving Room...
              </Text>
              <Text className="text-rose-400/80 text-xs font-medium mt-2">
                Disconnecting from partner
              </Text>
            </View>
          </View>
        )}

        <Modal
          visible={!!selectedReceivedCard}
          transparent={true}
          animationType="fade"
          onRequestClose={() => {
            if (selectedReceivedCard) setDismissedCardIds((prev) => [...prev, selectedReceivedCard.id]);
            setSelectedReceivedCard(null);
            setShowDeflectDropdown(false);
          }}
        >
          <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.85)", justifyContent: "center", alignItems: "center" }}>
            <View style={{ width: '88%', maxHeight: '85%', backgroundColor: isDark ? '#130508' : '#FFFFFF', borderRadius: 32, padding: 16, borderColor: isDark ? '#3a131a' : '#E5E7EB', borderWidth: 1 }}>
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}>
              {/* Image Section */}
              {selectedReceivedCard && (
                  <View style={{ width: '100%', height: 180, borderRadius: 24, overflow: 'hidden', marginBottom: 16 }}>
                    <Image source={getCardImage(selectedReceivedCard)} style={{ width: '100%', height: '100%' }} />
                  
                  {/* Badge */}
                  <View style={{ position: 'absolute', top: 12, left: 12, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, flexDirection: 'row', alignItems: 'center' }}>
                    <Ionicons name="mail-unread" size={12} color="#ff2d55" />
                    <Text style={{ color: '#ff2d55', fontSize: 10, fontWeight: '900', marginLeft: 4, letterSpacing: 0.5 }}>NEW DARE</Text>
                  </View>

                  {/* Close X */}
                  <TouchableOpacity 
                    style={{ position: 'absolute', top: 12, right: 12, width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' }}
                    onPress={() => {
                      if (selectedReceivedCard) setDismissedCardIds((prev) => [...prev, selectedReceivedCard.id]);
                      setSelectedReceivedCard(null);
                    }}
                  >
                    <Ionicons name="close" size={16} color="#ffffff" />
                  </TouchableOpacity>
                </View>
              )}

              {/* Text Info */}
              <View style={{ paddingHorizontal: 4 }}>
                <Text style={{ color: '#ff2d55', fontSize: 10, fontWeight: '800', letterSpacing: 0.5, marginBottom: 6, textTransform: 'uppercase' }}>
                  {selectedReceivedCard?.card?.category || 'GENERAL'}
                </Text>
                <Text style={{ color: isDark ? 'white' : '#111827', fontSize: 24, fontWeight: 'bold', marginBottom: 8 }}>
                  {selectedReceivedCard?.card?.title || 'Unknown Dare'}
                </Text>
                <Text style={{ color: isDark ? '#A09CA3' : '#6B7280', fontSize: 14, lineHeight: 20, marginBottom: 20 }}>
                  {selectedReceivedCard?.card?.description || 'No description provided.'}
                </Text>

                {/* Timer Row */}
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: isDark ? '#1d090d' : '#FFF1F2', borderRadius: 16, padding: 12, marginBottom: 20, borderWidth: 1, borderColor: isDark ? '#331219' : '#FFE4E6' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Text style={{ color: isDark ? '#a19ca3' : '#9F1239', fontSize: 13, fontWeight: '600' }}>Time left to decide</Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: isDark ? '#361118' : '#FFE4E6', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 }}>
                    {getTargetDateStr(selectedReceivedCard) ? (
                      <CountdownTimer targetDate={getTargetDateStr(selectedReceivedCard)} />
                    ) : (
                      <>
                        <Ionicons name="timer-outline" size={14} color="#ff2d55" />
                        <Text style={{ color: '#ff2d55', fontSize: 12, fontWeight: 'bold', marginLeft: 4 }}>23h 59m</Text>
                      </>
                    )}
                  </View>
                </View>

                {/* Actions — context-aware based on card status */}
                {(selectedReceivedCard?.status === 'IN_PROGRESS' || selectedReceivedCard?.status === 'ACCEPTED') ? (
                  <TouchableOpacity 
                    style={{ backgroundColor: '#7C3AED', borderRadius: 16, paddingVertical: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}
                    onPress={() => selectedReceivedCard && handleCompleteCard(selectedReceivedCard.id)}
                  >
                    <Ionicons name="checkmark-circle-outline" size={18} color="white" style={{ position: 'absolute', left: 16 }} />
                    <Text style={{ color: 'white', fontSize: 16, fontWeight: 'bold' }}>Mark as Completed</Text>
                    <Ionicons name="chevron-forward" size={18} color="white" style={{ position: 'absolute', right: 16 }} />
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity 
                    style={{ backgroundColor: '#de3355', borderRadius: 16, paddingVertical: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}
                    onPress={() => selectedReceivedCard && handleAcceptCard(selectedReceivedCard.id)}
                  >
                    <Ionicons name="paper-plane-outline" size={18} color="white" style={{ position: 'absolute', left: 16 }} />
                    <Text style={{ color: 'white', fontSize: 16, fontWeight: 'bold' }}>Accept Challenge</Text>
                    <Ionicons name="chevron-forward" size={18} color="white" style={{ position: 'absolute', right: 16 }} />
                  </TouchableOpacity>
                )}

                {/* Deflect (only if not yet accepted) */}
                {!(selectedReceivedCard?.status === 'IN_PROGRESS' || selectedReceivedCard?.status === 'ACCEPTED') && (
                  <TouchableOpacity 
                    style={{ backgroundColor: isDark ? '#210d11' : '#FFF7ED', borderRadius: 16, paddingVertical: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 12, borderWidth: 1, borderColor: isDark ? '#3d1620' : '#FFEDD5' }}
                    onPress={() => {
                      if (deflectCardsCount > 0) {
                        setShowDeflectDropdown(!showDeflectDropdown);
                      } else {
                        setCustomAlert({ visible: true, title: "No Deflect Cards", message: "You do not have any deflect cards available." });
                      }
                    }}
                  >
                    <Ionicons name="return-up-back" size={18} color={isDark ? "#ff8fab" : "#C2410C"} style={{ position: 'absolute', left: 16 }} />
                    <Text style={{ color: isDark ? '#ff8fab' : '#C2410C', fontSize: 14, fontWeight: 'bold' }}>Deflect Card ({deflectCardsCount} left)</Text>
                    <Ionicons name="chevron-down" size={18} color={isDark ? "#ff8fab" : "#C2410C"} style={{ position: 'absolute', right: 16 }} />
                  </TouchableOpacity>
                )}

                {/* Deflect Dropdown (if toggled) */}
                {showDeflectDropdown && deflectCards.length > 0 && !(selectedReceivedCard?.status === 'IN_PROGRESS' || selectedReceivedCard?.status === 'ACCEPTED') && (
                  <View style={{ backgroundColor: isDark ? '#2a1217' : '#F9FAFB', borderRadius: 16, padding: 12, marginBottom: 12, borderWidth: 1, borderColor: isDark ? '#4a1b26' : '#E5E7EB' }}>
                    <Text style={{ color: isDark ? '#ff8fab' : '#C2410C', fontSize: 12, fontWeight: 'bold', marginBottom: 8, textAlign: 'center' }}>SELECT A CARD TO SEND BACK</Text>
                    {deflectCards.map((dc: any) => (
                      <TouchableOpacity
                        key={dc.id}
                        style={{ backgroundColor: isDark ? '#3d1a22' : '#FFF7ED', borderRadius: 12, padding: 12, marginBottom: 8 }}
                        onPress={() => {
                          if (selectedReceivedCard) handleDeflectCard(selectedReceivedCard.id, dc.id);
                        }}
                      >
                        <Text style={{ color: isDark ? 'white' : '#111827', fontSize: 14, fontWeight: 'bold' }}>{(dc.cards || dc.card)?.name || 'Power Card'}</Text>
                        <Text style={{ color: isDark ? '#ffb3c6' : '#EA580C', fontSize: 11, marginTop: 4 }}>{(dc.cards || dc.card)?.power_description}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                {/* Reject (only if not yet accepted) */}
                {!(selectedReceivedCard?.status === 'IN_PROGRESS' || selectedReceivedCard?.status === 'ACCEPTED') && (
                  <TouchableOpacity 
                    style={{ backgroundColor: isDark ? '#1d090d' : '#F3F4F6', borderRadius: 16, paddingVertical: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 16, borderWidth: 1, borderColor: isDark ? '#331219' : '#E5E7EB' }}
                    onPress={() => selectedReceivedCard && handleRejectCard(selectedReceivedCard.id, selectedReceivedCard.room_id || activeRoom?.id || "")}
                  >
                    <Ionicons name="ban-outline" size={18} color={isDark ? "#ffb3c6" : "#4B5563"} style={{ position: 'absolute', left: 16 }} />
                    <Text style={{ color: isDark ? '#ffb3c6' : '#4B5563', fontSize: 14, fontWeight: 'bold' }}>Reject (Penalty: 1 Card)</Text>
                    <Ionicons name="chevron-forward" size={18} color={isDark ? "#ffb3c6" : "#4B5563"} style={{ position: 'absolute', right: 16 }} />
                  </TouchableOpacity>
                )}

                {/* Decide Later */}
                <TouchableOpacity 
                  style={{ alignItems: 'center', paddingVertical: 8 }}
                  onPress={() => {
                    if (selectedReceivedCard) setDismissedCardIds((prev) => [...prev, selectedReceivedCard.id]);
                    setSelectedReceivedCard(null);
                  }}
                >
                  <Text style={{ color: isDark ? '#88848a' : '#6B7280', fontSize: 12, fontWeight: '600' }}>Decide Later &gt;</Text>
                </TouchableOpacity>
              </View>
              </ScrollView>
            </View>
          </View>
        </Modal>

        {/* ── Penalty Gift Modal (When Partner Rejects) ── */}
        <Modal
          animationType="slide"
          transparent={true}
          visible={penaltyGiftModalVisible}
          onRequestClose={() => setPenaltyGiftModalVisible(false)}
        >
          <View className="flex-1 justify-center items-center bg-black/60 px-4">
            <View className="w-full bg-white dark:bg-[#1f0f13] rounded-[32px] overflow-hidden items-center p-6 border border-slate-200 dark:border-rose-950/40 shadow-xl shadow-rose-900/20">
              <View className="w-20 h-20 rounded-full bg-rose-100 dark:bg-rose-950/40 items-center justify-center mb-5 border-4 border-white dark:border-[#1f0f13] -mt-12">
                <Ionicons
                  name="gift"
                  size={32}
                  color={isDark ? "#fda4af" : "#e11d48"}
                />
              </View>
              <Text className="text-2xl font-black text-slate-900 dark:text-white text-center mb-2 tracking-tight">
                Penalty Gift Received!
              </Text>
              <Text className="text-[13px] text-slate-500 dark:text-slate-400 text-center mb-6 px-2 font-medium leading-5">
                Your partner rejected your dare! As a penalty, one of their
                cards has been transferred to your deck:
              </Text>

              {penaltyGiftCard && (
                <View className="w-full bg-slate-50 dark:bg-[#271318]/50 rounded-2xl p-4 border border-slate-200 dark:border-rose-950/30 mb-6 flex-row items-center">
                  <Image
                      source={getCardImage(penaltyGiftCard)}
                      className="w-14 h-14 rounded-xl mr-4"
                  />
                  <View className="flex-1">
                    <Text className="text-[10px] font-bold text-rose-500 uppercase tracking-widest mb-1">
                      {penaltyGiftCard.category || "REWARD CARD"}
                    </Text>
                    <Text className="text-[15px] font-bold text-slate-800 dark:text-white leading-tight">
                      {penaltyGiftCard.name || penaltyGiftCard.title || "Mystery Card"}
                    </Text>
                  </View>
                </View>
              )}

              <TouchableOpacity
                className="w-full bg-rose-500 dark:bg-rose-600 py-4 rounded-2xl items-center"
                onPress={() => setPenaltyGiftModalVisible(false)}
              >
                <Text className="text-white font-bold text-[15px] tracking-wide">
                  Awesome!
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
        <CustomAlertModal config={customAlert} onClose={() => setCustomAlert(prev => ({ ...prev, visible: false }))} />
        <FreePlanEndModal
          visible={showPlansModal}
          onClose={() => setShowPlansModal(false)}
          onSuccess={async () => {
            try {
              setActionLoading(true);
              const room = await getActiveRoom();
              if (room) {
                setActiveRoom(room);
                setRoomModalVisible(false);
                setSelectedExpiry('30_DAYS');
              }
            } catch (err: any) {
              console.warn('[Dashboard] Refresh 30-day room notice:', err?.message);
            } finally {
              setActionLoading(false);
            }
          }}
          reason={plansModalReason}
        />
        </SafeAreaView>
      </ErrorBoundary>
    );
}


