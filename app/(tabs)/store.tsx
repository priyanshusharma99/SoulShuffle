import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Animated,
  DeviceEventEmitter,
  FlatList,
  Image,
  Modal,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useUserAvatar } from '@/hooks/use-user-avatar';
import AvatarImage from '@/components/AvatarImage';
import { useSidebar } from '@/context/SidebarContext';
import { getActiveRoom, Room } from '@/services/roomService';
import { CARD_PACKS, CardPack } from '@/constants/cardPacks';
import {
  buildPackCards,
  clearPendingPackPurchase,
  createPackOrderId,
  fulfillPackOnBackend,
  loadPackAvailability,
  loadPendingPackPurchase,
  logPackPurchased,
  PackAvailability,
  PendingPackPurchase,
  savePendingPackPurchase,
  saveUnlockedPack,
  updatePendingPackPurchase,
} from '@/services/cardPackService';
import RevenueCatService from '@/services/revenueCatService';
import FreePlanEndModal from '@/components/FreePlanEndModal';

const PINK = '#FF2E7E';
const DEEP_PINK = '#E11D48';
const GAP = 18;
const TILE_W = 96;
const TILE_GAP = 10;

type PayState = 'idle' | 'processing' | 'failed' | 'unallocated';

const isPaidJourney = (room: Room | null) =>
  !!room &&
  room.expiry_type === '30_DAYS' &&
  room.status !== 'EXPIRED' &&
  room.status !== 'COMPLETED';

const EMPTY_AVAILABILITY: PackAvailability = {
  masterCardsLoaded: false,
  masterCards: [],
  buyerDeckIds: new Set<string>(),
  partnerDoneIds: new Set<string>(),
  counts: {},
};

export default function StoreScreen() {
  const router = useRouter();
  const userAvatar = useUserAvatar();
  const { openSidebar } = useSidebar();
  const isDark = useColorScheme() === 'dark';
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const cardWidth = Math.min(330, Math.round(width * 0.78));
  const cardHeight = Math.round(cardWidth * 1.42);
  const snap = cardWidth + GAP;
  const sidePad = Math.max(20, Math.round((width - cardWidth) / 2));

  const [loading, setLoading] = useState(true);
  const [is30Days, setIs30Days] = useState(false);
  const [isWaitingPartner, setIsWaitingPartner] = useState(false);
  const [availability, setAvailability] =
    useState<PackAvailability>(EMPTY_AVAILABILITY);
  const [index, setIndex] = useState(0);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [selectedPack, setSelectedPack] = useState<CardPack | null>(null);
  const [payState, setPayState] = useState<PayState>('idle');
  const [payError, setPayError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingPackPurchase | null>(null);
  const [lastAttempt, setLastAttempt] = useState<{
    pack: CardPack;
    orderId: string;
    cards: any[];
    transactionId?: string;
    room: Room | null;
  } | null>(null);

  const [showPlans, setShowPlans] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastAnim = useRef(new Animated.Value(0)).current;
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skeletonAnim = useRef(new Animated.Value(0.35)).current;

  const carouselRef = useRef<FlatList<CardPack>>(null);
  const tilesRef = useRef<ScrollView>(null);
  const buyingRef = useRef(false);
  const initializedRef = useRef(false);

  const pageBg = isDark ? '#0F0608' : '#FDFAF9';
  const titleColor = isDark ? '#FFFFFF' : '#170B10';
  const subtitleColor = isDark
    ? 'rgba(255,255,255,0.55)'
    : 'rgba(23,11,16,0.55)';
  const sectionColor = isDark ? '#FFFFFF' : '#170B10';
  const dotInactive = isDark
    ? 'rgba(255,255,255,0.16)'
    : 'rgba(23,11,16,0.14)';

  const showToast = useCallback(
    (message: string) => {
      setToast(message);
      toastAnim.stopAnimation();
      Animated.timing(toastAnim, {
        toValue: 1,
        duration: 200,
        useNativeDriver: true,
      }).start();
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => {
        Animated.timing(toastAnim, {
          toValue: 0,
          duration: 220,
          useNativeDriver: true,
        }).start(() => setToast(null));
      }, 3400);
    },
    [toastAnim]
  );

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    []
  );

  useEffect(() => {
    if (!loading) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(skeletonAnim, {
          toValue: 0.85,
          duration: 750,
          useNativeDriver: true,
        }),
        Animated.timing(skeletonAnim, {
          toValue: 0.3,
          duration: 750,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [loading, skeletonAnim]);

  const load = useCallback(async () => {
    if (!initializedRef.current) setLoading(true);
    try {
      const activeRoom = await getActiveRoom().catch(() => null);
      setIs30Days(isPaidJourney(activeRoom));
      setIsWaitingPartner(
        Boolean(activeRoom && isPaidJourney(activeRoom) && (!activeRoom.partner_id || activeRoom.status !== 'ACTIVE'))
      );

      const avail = await loadPackAvailability(activeRoom);
      setAvailability(avail);

      const pendingPurchase = await loadPendingPackPurchase();
      setPending(pendingPurchase);
    } catch (error) {
      console.warn('[Store] Load error:', error);
    } finally {
      initializedRef.current = true;
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const scrollToIndex = useCallback(
    (nextIndex: number, animated = true) => {
      const clamped = Math.max(0, Math.min(CARD_PACKS.length - 1, nextIndex));
      setIndex(clamped);
      carouselRef.current?.scrollToOffset({
        offset: clamped * snap,
        animated,
      });
      tilesRef.current?.scrollTo({
        x: Math.max(0, clamped * (TILE_W + TILE_GAP) - 40),
        animated,
      });
    },
    [snap]
  );

  const openPack = useCallback(
    async (pack: CardPack) => {
      if (!is30Days) return;
      const count = availability.counts[pack.id];
      if (
        availability.masterCardsLoaded &&
        typeof count === 'number' &&
        count < pack.cardCount
      )
        return;

      buyingRef.current = false;
      setSelectedPack(pack);
      setPayState('idle');
      setPayError(null);
      setLastAttempt(null);
      setSheetOpen(true);

      // If the 30-day journey ended while the screen was open, close the sheet
      // and show the free-game state.
      const activeRoom = await getActiveRoom().catch(() => null);
      if (!isPaidJourney(activeRoom)) {
        setIs30Days(false);
        setSheetOpen(false);
        showToast('Packs unlock on your 30-day journey');
      }
    },
    [availability.counts, is30Days, showToast]
  );

  const closeSheet = useCallback(() => {
    if (payState === 'processing') return;
    setSheetOpen(false);
    setPayState('idle');
    setPayError(null);
  }, [payState]);

  const handlePay = useCallback(async () => {
    if (!selectedPack || buyingRef.current) return;
    const pack = selectedPack;
    buyingRef.current = true;
    setPayState('processing');
    setPayError(null);

    try {
      // 1. Never charge unless the 30-day journey is still active.
      const activeRoom = await getActiveRoom().catch(() => null);
      if (!activeRoom || !isPaidJourney(activeRoom)) {
        buyingRef.current = false;
        setSheetOpen(false);
        setPayState('idle');
        setIs30Days(false);
        showToast('Packs unlock on your 30-day journey');
        return;
      }

      if (!activeRoom.partner_id || activeRoom.status !== 'ACTIVE') {
        buyingRef.current = false;
        setPayState('failed');
        setPayError(
          "Your partner hasn't joined the room yet. You can buy extra packs once your partner joins."
        );
        return;
      }

      // 2. Re-check the deck right before charging.
      const avail = await loadPackAvailability(activeRoom);
      setAvailability(avail);

      if (!avail.masterCardsLoaded) {
        buyingRef.current = false;
        setPayState('failed');
        setPayError(
          "We couldn't load the cards just now. You weren't charged."
        );
        return;
      }

      const availableCount = avail.counts[pack.id] ?? 0;
      if (availableCount < pack.cardCount) {
        buyingRef.current = false;
        setPayState('failed');
        setPayError(
          "You've played all of these cards. Nothing was charged — try another pack."
        );
        return;
      }

      // Never charge twice while a previous pack still needs restoring.
      const leftover = await loadPendingPackPurchase();
      if (leftover) {
        setPending(leftover);
        setSheetOpen(false);
        setPayState('idle');
        buyingRef.current = false;
        showToast(
          "Restore your last pack first — you won't be charged again."
        );
        return;
      }

      const orderId = createPackOrderId();
      const pendingRecord: PendingPackPurchase = {
        orderId,
        packId: pack.id,
        roomId: activeRoom.id,
        productId: pack.productId,
        createdAt: new Date().toISOString(),
        stage: 'paying',
      };
      await savePendingPackPurchase(pendingRecord);
      setPending(pendingRecord);

      // 3. Open the store payment sheet.
      const payment = await RevenueCatService.purchaseConsumable(pack.productId);

      if (payment.cancelled) {
        await clearPendingPackPurchase();
        setPending(null);
        buyingRef.current = false;
        setPayState('idle');
        return;
      }

      if (!payment.success) {
        await clearPendingPackPurchase();
        setPending(null);
        buyingRef.current = false;
        setPayState('failed');
        setPayError(
          payment.unavailable
            ? payment.error ||
                'This pack is not available yet. Please try again later.'
            : "Your payment didn't go through. Try again."
        );
        return;
      }

      // 4. Payment succeeded. Pick the 3 cards and save them locally first so
      // the user can see them immediately.
      const cards = buildPackCards(pack, avail);
      const updatedPending = await updatePendingPackPurchase({
        stage: 'delivering',
        cards,
        transactionId: payment.transactionId,
      });
      setPending(updatedPending || pendingRecord);

      await saveUnlockedPack(pack, activeRoom, cards, orderId);
      logPackPurchased(pack);

      setAvailability((previous) => ({
        ...previous,
        counts: {
          ...previous.counts,
          [pack.id]: Math.max(
            0,
            (previous.counts[pack.id] ?? cards.length) - cards.length
          ),
        },
      }));

      const attempt = {
        pack,
        orderId,
        cards,
        transactionId: payment.transactionId,
        room: activeRoom,
      };
      setLastAttempt(attempt);

      // 5. Sync the deck on the backend. Retry twice before showing the
      // "restore" state.
      let fulfilled = false;
      for (let i = 0; i < 3 && !fulfilled; i += 1) {
        const result = await fulfillPackOnBackend(
          pack,
          activeRoom,
          orderId,
          cards,
          payment.transactionId
        );
        fulfilled = result.ok;
      }

      buyingRef.current = false;

      if (fulfilled) {
        await clearPendingPackPurchase();
        setPending(null);
        setSheetOpen(false);
        setPayState('idle');
        showToast('3 cards added to your deck');
        loadPackAvailability(activeRoom).then(setAvailability).catch(() => {});
      } else {
        setPayState('unallocated');
      }
    } catch (error: any) {
      console.warn('[Store] Purchase error:', error);
      buyingRef.current = false;
      setPayState('failed');
      setPayError(
        error?.message || "Your payment didn't go through. Try again."
      );
    }
  }, [selectedPack, showToast]);

  const handleRestoreAttempt = useCallback(async () => {
    if (!lastAttempt || buyingRef.current) return;
    buyingRef.current = true;
    setPayState('processing');
    setPayError(null);

    const { pack, orderId, cards, transactionId, room: attemptRoom } =
      lastAttempt;

    let fulfilled = false;
    for (let i = 0; i < 3 && !fulfilled; i += 1) {
      const result = await fulfillPackOnBackend(
        pack,
        attemptRoom,
        orderId,
        cards,
        transactionId
      );
      fulfilled = result.ok;
    }

    buyingRef.current = false;

    if (fulfilled) {
      await clearPendingPackPurchase();
      setPending(null);
      setSheetOpen(false);
      setPayState('idle');
      showToast('3 cards added to your deck');
      loadPackAvailability(attemptRoom).then(setAvailability).catch(() => {});
    } else {
      setPayState('unallocated');
      setPayError(
        'Still syncing. Your cards are saved on this phone — no need to pay again.'
      );
    }
  }, [lastAttempt, showToast]);

  const handleRestorePending = useCallback(async () => {
    if (!pending || buyingRef.current) return;
    const pack = CARD_PACKS.find((item) => item.id === pending.packId);
    if (!pack) {
      await clearPendingPackPurchase();
      setPending(null);
      showToast('This pack is no longer available.');
      return;
    }

    buyingRef.current = true;
    try {
      const activeRoom = await getActiveRoom().catch(() => null);

      if (
        !isPaidJourney(activeRoom) ||
        !activeRoom ||
        (pending.roomId && activeRoom.id !== pending.roomId)
      ) {
        showToast(
          'This pack belongs to an earlier journey. Contact support with your order ID for a refund.'
        );
        return;
      }

      let cards = pending.cards;
      if (!Array.isArray(cards) || cards.length < pack.cardCount) {
        const avail = await loadPackAvailability(activeRoom);
        if (!avail.masterCardsLoaded) {
          showToast("We couldn't load your deck. Please try again.");
          return;
        }
        cards = buildPackCards(pack, avail);
        await updatePendingPackPurchase({ stage: 'delivering', cards });
      }

      await saveUnlockedPack(pack, activeRoom, cards, pending.orderId);

      let fulfilled = false;
      for (let i = 0; i < 3 && !fulfilled; i += 1) {
        const result = await fulfillPackOnBackend(
          pack,
          activeRoom,
          pending.orderId,
          cards,
          pending.transactionId
        );
        fulfilled = result.ok;
      }

      if (fulfilled) {
        await clearPendingPackPurchase();
        setPending(null);
        showToast('3 cards added to your deck');
        loadPackAvailability(activeRoom).then(setAvailability).catch(() => {});
      } else {
        showToast(
          "Still syncing — no need to pay again. We'll keep your pack safe."
        );
      }
    } finally {
      buyingRef.current = false;
    }
  }, [pending, showToast]);

  const renderPackCard = useCallback(
    ({ item, index: itemIndex }: { item: CardPack; index: number }) => {
      const active = itemIndex === index;
      const count = availability.counts[item.id];
      const soldOut =
        is30Days &&
        availability.masterCardsLoaded &&
        typeof count === 'number' &&
        count < item.cardCount;
      const locked = !is30Days;

      return (
        <TouchableOpacity
          activeOpacity={0.92}
          onPress={() => {
            if (locked) {
              DeviceEventEmitter.emit('app:showPlansModal', { reason: 'home_banner' });
              return;
            }
            openPack(item);
          }}
          disabled={soldOut}
          style={[
            styles.packCardWrap,
            {
              width: cardWidth,
              height: cardHeight,
              marginRight: GAP,
              opacity: soldOut ? 0.45 : 1,
              transform: [{ scale: active ? 1 : 0.98 }],
            },
          ]}
        >
          <View
            style={[
              styles.packCard,
              {
                borderColor: active
                  ? 'rgba(255,46,126,0.65)'
                  : 'rgba(255,255,255,0.08)',
              },
            ]}
          >
            <Image
              source={
                typeof item.image === 'number' ? item.image : { uri: item.image }
              }
              style={{ width: '100%', height: '100%', position: 'absolute', top: 0, left: 0 }}
              resizeMode="cover"
            />

            <View style={styles.tagPill}>
              <Text style={styles.tagText}>{item.tag}</Text>
            </View>

            <View style={styles.packCardContent}>
              <Text style={styles.packName}>{item.name}</Text>
              <Text style={styles.packDescription} numberOfLines={3}>
                {item.description}
              </Text>

              <View style={styles.packFooter}>
                <Text style={styles.packPrice}>
                  {soldOut
                    ? "You've played them all 🎉"
                    : `${item.cardCount} cards · ₹${item.price}`}
                </Text>
                {!soldOut && (
                  <View
                    style={[
                      styles.packArrow,
                      {
                        backgroundColor: locked
                          ? 'rgba(255,255,255,0.14)'
                          : PINK,
                      },
                    ]}
                  >
                    <Ionicons
                      name={locked ? 'lock-closed' : 'arrow-forward'}
                      size={18}
                      color="#FFFFFF"
                    />
                  </View>
                )}
              </View>
            </View>
          </View>
        </TouchableOpacity>
      );
    },
    [availability.counts, cardHeight, cardWidth, index, is30Days, openPack]
  );

  const renderTile = useCallback(
    (pack: CardPack, itemIndex: number) => {
      const active = itemIndex === index;
      const count = availability.counts[pack.id];
      const soldOut =
        is30Days &&
        availability.masterCardsLoaded &&
        typeof count === 'number' &&
        count < pack.cardCount;
      const locked = !is30Days;

      return (
        <TouchableOpacity
          key={pack.id}
          activeOpacity={0.85}
          onPress={() => scrollToIndex(itemIndex)}
          style={styles.tileWrap}
        >
          <View
            style={[
              styles.tileImageWrap,
              {
                borderColor: active ? PINK : 'rgba(255,255,255,0.10)',
                borderWidth: active ? 2 : 1,
                opacity: soldOut ? 0.55 : 1,
              },
            ]}
          >
            <Image
              source={
                typeof pack.image === 'number'
                  ? pack.image
                  : { uri: pack.image }
              }
              style={{ width: '100%', height: '100%' }}
              resizeMode="cover"
            />
          </View>
          <Text
            numberOfLines={2}
            style={[
              styles.tileName,
              { color: active ? titleColor : subtitleColor },
            ]}
          >
            {pack.name}
          </Text>
        </TouchableOpacity>
      );
    },
    [
      availability.counts,
      index,
      is30Days,
      scrollToIndex,
      subtitleColor,
      titleColor,
    ]
  );

  const sheetPack = selectedPack;
  const busy = payState === 'processing';

  return (
    <View style={{ flex: 1, backgroundColor: pageBg, paddingTop: insets.top }}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 130 }}
      >
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity onPress={openSidebar} hitSlop={8}>
            <Ionicons
              name="menu-outline"
              size={30}
              color={isDark ? '#FFFFFF' : '#9F1239'}
            />
          </TouchableOpacity>
          <Text style={styles.brand}>SoulShuffle</Text>
          <TouchableOpacity onPress={() => router.push('/profile')}>
            <AvatarImage
              url={userAvatar}
              style={styles.avatar}
            />
          </TouchableOpacity>
        </View>

        {/* Title */}
        <View style={styles.titleBlock}>
          <Text style={[styles.title, { color: titleColor }]}>Card Store</Text>
          <Text style={[styles.subtitle, { color: subtitleColor }]}>
            Ran out of cards? Top up your deck anytime.
          </Text>
        </View>

        {/* Pending purchase recovery */}
        {!!pending && !loading && (
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={handleRestorePending}
            style={styles.pendingBanner}
          >
            <View style={styles.pendingIcon}>
              <Ionicons name="refresh" size={18} color="#F5B942" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.pendingTitle, { color: titleColor }]}>
                Finish your last pack
              </Text>
              <Text style={[styles.pendingText, { color: subtitleColor }]}>
                If your payment went through, restore your 3 cards. You won&apos;t
                be charged again.
              </Text>
            </View>
            <Text style={styles.pendingAction}>Restore</Text>
          </TouchableOpacity>
        )}

        {/* Free-game banner */}
        {!loading && !is30Days && (
          <View style={styles.freeBanner}>
            <View style={styles.freeIcon}>
              <Ionicons name="lock-closed" size={17} color="#FF6BA6" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.freeTitle, { color: titleColor }]}>
                Packs unlock on your 30-day journey
              </Text>
              <Text style={[styles.freeText, { color: subtitleColor }]}>
                Top up your deck anytime once it starts.
              </Text>
            </View>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => setShowPlans(true)}
              style={styles.freeAction}
            >
              <Text style={styles.freeActionText}>See journey</Text>
            </TouchableOpacity>
          </View>
        )}

        {is30Days && isWaitingPartner && (
          <View style={styles.freeBanner}>
            <View style={styles.freeIcon}>
              <Ionicons name="people-outline" size={17} color="#FF6BA6" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.freeTitle, { color: titleColor }]}>
                Waiting for your partner to join
              </Text>
              <Text style={[styles.freeText, { color: subtitleColor }]}>
                You can buy extra card packs once your partner joins your room.
              </Text>
            </View>
          </View>
        )}

        {loading ? (
          <View style={styles.skeletonWrap}>
            <Animated.View
              style={[
                styles.skeletonCard,
                {
                  width: cardWidth,
                  height: cardHeight,
                  opacity: skeletonAnim,
                },
              ]}
            />
            <View style={styles.skeletonTiles}>
              {[0, 1, 2, 3].map((item) => (
                <Animated.View
                  key={item}
                  style={[styles.skeletonTile, { opacity: skeletonAnim }]}
                />
              ))}
            </View>
          </View>
        ) : (
          <>
            {/* Carousel */}
            <FlatList
              ref={carouselRef}
              data={CARD_PACKS}
              keyExtractor={(item) => item.id}
              renderItem={renderPackCard}
              horizontal
              showsHorizontalScrollIndicator={false}
              snapToInterval={snap}
              decelerationRate="fast"
              disableIntervalMomentum
              contentContainerStyle={{
                paddingLeft: sidePad,
                paddingRight: sidePad,
                paddingTop: 18,
              }}
              getItemLayout={(_, itemIndex) => ({
                length: snap,
                offset: snap * itemIndex,
                index: itemIndex,
              })}
              onMomentumScrollEnd={(event) => {
                const nextIndex = Math.round(
                  event.nativeEvent.contentOffset.x / snap
                );
                const clamped = Math.max(
                  0,
                  Math.min(CARD_PACKS.length - 1, nextIndex)
                );
                setIndex(clamped);
                tilesRef.current?.scrollTo({
                  x: Math.max(0, clamped * (TILE_W + TILE_GAP) - 40),
                  animated: true,
                });
              }}
            />

            {/* Dots */}
            <View style={styles.dots}>
              {CARD_PACKS.map((pack, itemIndex) => (
                <View
                  key={pack.id}
                  style={{
                    height: 6,
                    width: itemIndex === index ? 18 : 6,
                    borderRadius: 3,
                    marginHorizontal: 3,
                    backgroundColor:
                      itemIndex === index ? PINK : dotInactive,
                  }}
                />
              ))}
            </View>

            {/* All packs */}
            <Text style={[styles.allPacks, { color: sectionColor }]}>
              All packs
            </Text>
            <ScrollView
              ref={tilesRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 4 }}
            >
              {CARD_PACKS.map((pack, itemIndex) => renderTile(pack, itemIndex))}
            </ScrollView>
          </>
        )}
      </ScrollView>

      {/* Toast */}
      {!!toast && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.toastWrap,
            {
              top: insets.top + 10,
              opacity: toastAnim,
              transform: [
                {
                  translateY: toastAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-18, 0],
                  }),
                },
              ],
            },
          ]}
        >
          <View style={styles.toastBox}>
            <Ionicons name="checkmark-circle" size={19} color="#34D399" />
            <Text style={styles.toastText}>{toast}</Text>
          </View>
        </Animated.View>
      )}

      {/* Confirm sheet */}
      <Modal
        visible={sheetOpen}
        transparent
        animationType="slide"
        onRequestClose={closeSheet}
      >
        <View style={styles.sheetBackdrop}>
          <TouchableOpacity
            style={{ flex: 1 }}
            activeOpacity={1}
            onPress={closeSheet}
          />

          <View
            style={[
              styles.sheet,
              { paddingBottom: Math.max(22, insets.bottom + 14) },
            ]}
          >
            <View style={styles.sheetHandle} />

            {!!sheetPack && (
              <>
                <View style={styles.sheetHeader}>
                  <View style={styles.sheetThumb}>
                    <Image
                      source={
                        typeof sheetPack.image === 'number'
                          ? sheetPack.image
                          : { uri: sheetPack.image }
                      }
                      style={StyleSheet.absoluteFill}
                      resizeMode="cover"
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.sheetTag}>{sheetPack.tag}</Text>
                    <Text style={styles.sheetName}>{sheetPack.name}</Text>
                    <Text style={styles.sheetDesc}>
                      {sheetPack.description}
                    </Text>
                    <Text style={styles.sheetPrice}>
                      {sheetPack.cardCount} cards · ₹{sheetPack.price}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={closeSheet}
                    hitSlop={10}
                    style={styles.sheetClose}
                    disabled={busy}
                  >
                    <Ionicons name="close" size={18} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>

                <View style={styles.sheetNote}>
                  <Ionicons
                    name="albums-outline"
                    size={16}
                    color="#FF8AB5"
                  />
                  <Text style={styles.sheetNoteText}>
                    Cards go into your deck. Your partner won&apos;t see which
                    ones until you send them.
                  </Text>
                </View>

                {payState === 'processing' ? (
                  <View style={styles.processingBox}>
                    <ActivityIndicator size="large" color={PINK} />
                    <Text style={styles.processingTitle}>
                      Payment is processing…
                    </Text>
                    <Text style={styles.processingText}>
                      We&apos;ll add your cards as soon as the store confirms.
                      You won&apos;t be charged twice.
                    </Text>
                  </View>
                ) : payState === 'failed' ? (
                  <View>
                    <View style={styles.failedBox}>
                      <Ionicons
                        name="alert-circle"
                        size={18}
                        color="#FF8A8A"
                      />
                      <Text style={styles.failedText}>
                        {payError ||
                          "Your payment didn't go through. Try again."}
                      </Text>
                    </View>
                    <TouchableOpacity
                      activeOpacity={0.88}
                      onPress={handlePay}
                      style={styles.payButton}
                    >
                      <Text style={styles.payButtonText}>
                        Try again · ₹{sheetPack.price}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      activeOpacity={0.7}
                      onPress={closeSheet}
                      style={styles.notNow}
                    >
                      <Text style={styles.notNowText}>Not now</Text>
                    </TouchableOpacity>
                  </View>
                ) : payState === 'unallocated' ? (
                  <View>
                    <View style={styles.unallocatedBox}>
                      <Ionicons
                        name="cloud-upload-outline"
                        size={18}
                        color="#F5B942"
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.unallocatedTitle}>
                          Payment received
                        </Text>
                        <Text style={styles.unallocatedText}>
                          {payError ||
                            'Your 3 cards are saved on this phone. Syncing them to your deck didn\u2019t finish — no need to pay again.'}
                        </Text>
                        {!!lastAttempt?.orderId && (
                          <Text style={styles.orderIdText}>
                            Order: {lastAttempt.orderId}
                          </Text>
                        )}
                        <Text style={styles.orderIdText}>
                          Keep this order ID — if your cards still don&apos;t
                          arrive, contact support for a refund.
                        </Text>
                      </View>
                    </View>
                    <TouchableOpacity
                      activeOpacity={0.88}
                      onPress={handleRestoreAttempt}
                      style={styles.payButton}
                    >
                      <Text style={styles.payButtonText}>Restore my cards</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      activeOpacity={0.7}
                      onPress={closeSheet}
                      style={styles.notNow}
                    >
                      <Text style={styles.notNowText}>Close</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View>
                    <TouchableOpacity
                      activeOpacity={0.88}
                      onPress={handlePay}
                      disabled={busy}
                      style={styles.payButton}
                    >
                      <Text style={styles.payButtonText}>
                        Pay ₹{sheetPack.price}
                      </Text>
                    </TouchableOpacity>

                    <View style={styles.trustRow}>
                      <Ionicons
                        name="lock-closed"
                        size={11}
                        color="#34D399"
                      />
                      <Text style={styles.trustText}>
                        UPI &amp; cards · Secure payment
                      </Text>
                    </View>

                    <TouchableOpacity
                      activeOpacity={0.7}
                      onPress={closeSheet}
                      style={styles.notNow}
                    >
                      <Text style={styles.notNowText}>Not now</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </>
            )}
          </View>
        </View>
      </Modal>

      <FreePlanEndModal
        visible={showPlans}
        onClose={() => setShowPlans(false)}
        reason="manual"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingTop: 10,
    paddingBottom: 8,
  },
  brand: {
    color: '#FF2E7E',
    fontSize: 21,
    fontWeight: '900',
    letterSpacing: -0.6,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,46,126,0.35)',
  },
  titleBlock: {
    paddingHorizontal: 22,
    marginTop: 10,
  },
  title: {
    fontSize: 30,
    fontWeight: '900',
    letterSpacing: -0.8,
  },
  subtitle: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 4,
  },
  pendingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginHorizontal: 20,
    marginTop: 14,
    padding: 13,
    borderRadius: 18,
    backgroundColor: 'rgba(245,185,66,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(245,185,66,0.30)',
  },
  pendingIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(245,185,66,0.14)',
  },
  pendingTitle: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
  },
  pendingText: {
    color: 'rgba(255,255,255,0.62)',
    fontSize: 10.5,
    lineHeight: 14,
    marginTop: 2,
  },
  pendingAction: {
    color: '#F5B942',
    fontSize: 11.5,
    fontWeight: '800',
  },
  freeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginHorizontal: 20,
    marginTop: 14,
    padding: 14,
    borderRadius: 20,
    backgroundColor: 'rgba(255,46,126,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,46,126,0.30)',
  },
  freeIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,46,126,0.16)',
  },
  freeTitle: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
  },
  freeText: {
    color: 'rgba(255,255,255,0.62)',
    fontSize: 10.5,
    lineHeight: 14,
    marginTop: 2,
  },
  freeAction: {
    backgroundColor: PINK,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
  },
  freeActionText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '800',
  },
  packCardWrap: {
    marginBottom: 4,
  },
  packCard: {
    flex: 1,
    borderRadius: 26,
    overflow: 'hidden',
    borderWidth: 1.4,
    backgroundColor: '#1A0911',
  },
  tagPill: {
    position: 'absolute',
    top: 14,
    left: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  tagText: {
    color: '#FFFFFF',
    fontSize: 8.5,
    fontWeight: '900',
    letterSpacing: 1.1,
  },
  packCardContent: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 16,
  },
  packName: {
    color: '#FFFFFF',
    fontSize: 23,
    fontWeight: '900',
    letterSpacing: -0.5,
  },
  packDescription: {
    color: 'rgba(255,255,255,0.80)',
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
    marginTop: 6,
  },
  packFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
  },
  packPrice: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    flex: 1,
    marginRight: 10,
  },
  packArrow: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 16,
  },
  allPacks: {
    fontSize: 17,
    fontWeight: '900',
    letterSpacing: -0.3,
    marginTop: 22,
    marginBottom: 12,
    paddingHorizontal: 22,
  },
  tileWrap: {
    width: TILE_W,
    marginRight: TILE_GAP,
    alignItems: 'center',
  },
  tileImageWrap: {
    width: TILE_W,
    height: 128,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#1A0911',
  },
  tileName: {
    fontSize: 9.5,
    lineHeight: 12,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 7,
    paddingHorizontal: 2,
  },
  skeletonWrap: {
    alignItems: 'center',
    paddingTop: 22,
  },
  skeletonCard: {
    borderRadius: 26,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  skeletonTiles: {
    flexDirection: 'row',
    gap: TILE_GAP,
    marginTop: 36,
  },
  skeletonTile: {
    width: TILE_W,
    height: 128,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  toastWrap: {
    position: 'absolute',
    left: 20,
    right: 20,
    zIndex: 50,
  },
  toastBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 12,
    paddingHorizontal: 15,
    borderRadius: 16,
    backgroundColor: '#0E3B2E',
    borderWidth: 1,
    borderColor: 'rgba(52,211,153,0.35)',
  },
  toastText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(4,1,3,0.72)',
  },
  sheet: {
    backgroundColor: '#170A10',
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    paddingHorizontal: 20,
    paddingTop: 10,
    borderTopWidth: 1,
    borderColor: 'rgba(255,46,126,0.22)',
  },
  sheetHandle: {
    width: 44,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignSelf: 'center',
    marginBottom: 16,
  },
  sheetHeader: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'flex-start',
  },
  sheetThumb: {
    width: 64,
    height: 64,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#240D16',
  },
  sheetTag: {
    color: '#FF8AB5',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 1.1,
  },
  sheetName: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: -0.4,
    marginTop: 2,
  },
  sheetDesc: {
    color: 'rgba(255,255,255,0.62)',
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '500',
    marginTop: 3,
  },
  sheetPrice: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
    marginTop: 7,
  },
  sheetClose: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  sheetNote: {
    flexDirection: 'row',
    gap: 9,
    alignItems: 'flex-start',
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 16,
    padding: 12,
    marginTop: 16,
    marginBottom: 16,
  },
  sheetNoteText: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: 11,
    lineHeight: 15.5,
    fontWeight: '500',
    flex: 1,
  },
  payButton: {
    backgroundColor: PINK,
    borderRadius: 999,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: PINK,
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 6,
  },
  payButtonText: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '900',
  },
  trustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    marginTop: 11,
  },
  trustText: {
    color: 'rgba(255,255,255,0.45)',
    fontSize: 10.5,
    fontWeight: '600',
  },
  notNow: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  notNowText: {
    color: 'rgba(255,255,255,0.55)',
    fontSize: 12.5,
    fontWeight: '700',
  },
  processingBox: {
    alignItems: 'center',
    paddingVertical: 22,
  },
  processingTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    marginTop: 14,
  },
  processingText: {
    color: 'rgba(255,255,255,0.55)',
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    marginTop: 6,
    maxWidth: '86%',
  },
  failedBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
    backgroundColor: 'rgba(225,29,72,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(225,29,72,0.28)',
    borderRadius: 16,
    padding: 12,
    marginBottom: 14,
  },
  failedText: {
    color: '#FFB4B4',
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: '600',
    flex: 1,
  },
  unallocatedBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
    backgroundColor: 'rgba(245,185,66,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(245,185,66,0.30)',
    borderRadius: 16,
    padding: 12,
    marginBottom: 14,
  },
  unallocatedTitle: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
  },
  unallocatedText: {
    color: 'rgba(255,255,255,0.66)',
    fontSize: 11,
    lineHeight: 15.5,
    fontWeight: '500',
    marginTop: 3,
  },
  orderIdText: {
    color: 'rgba(255,255,255,0.40)',
    fontSize: 9.5,
    fontWeight: '600',
    marginTop: 6,
  },
});
