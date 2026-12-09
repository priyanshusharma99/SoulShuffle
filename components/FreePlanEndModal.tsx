import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  TextInput,
  ActivityIndicator,
  Alert,
  Platform,
  Linking,
  DeviceEventEmitter,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import RevenueCatService from '@/services/revenueCatService';
import { getActiveRoom, leaveRoom, createRoom } from '@/services/roomService';
import CustomAlertModal from '@/components/CustomAlertModal';
import api from '@/services/api';

export type PricingVariantReason =
  | 'free_ended'
  | 'home_banner'
  | 'manual'
  | 'paid_ended'
  | 'plan_expired'
  | 'room_30_days'
  | 'limit_reached';

export interface FreePlanEndModalProps {
  visible: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  reason?: PricingVariantReason;
}

interface VariantCopy {
  pill: string;
  headlineLead: string;
  headlinePink: string;
  headlineTail?: string;
  subtitle: string;
  ctaPrefix: string;
}

function getVariantCopy(reason: PricingVariantReason): VariantCopy {
  switch (reason) {
    case 'free_ended':
    case 'plan_expired':
      return {
        pill: 'THAT WAS JUST THE WARM-UP',
        headlineLead: 'Ready to go ',
        headlinePink: 'deeper?',
        subtitle:
          'Your free game was the hello. The 30-day journey is where you really get to know each other again.',
        ctaPrefix: 'Start our journey',
      };
    case 'home_banner':
    case 'room_30_days':
      return {
        pill: 'MISSING THE CARDS ALREADY?',
        headlineLead: 'Pick up ',
        headlinePink: 'where you left',
        headlineTail: 'off',
        subtitle:
          '30 days of silly moments, sweet surprises and real talks, made just for you two.',
        ctaPrefix: 'Start our journey',
      };
    case 'paid_ended':
      return {
        pill: '30 DAYS. LOOK AT YOU TWO.',
        headlineLead: 'Keep ',
        headlinePink: 'the spark going',
        subtitle:
          'Every journey brings new cards. Same you two, new moments to make.',
        ctaPrefix: 'Start our next journey',
      };
    case 'manual':
    default:
      return {
        pill: "CURIOUS WHAT'S NEXT?",
        headlineLead: "There's so much more ",
        headlinePink: 'of you two',
        subtitle:
          'One journey, 30 days, and fresh cards that keep you laughing, talking and growing closer.',
        ctaPrefix: 'Start our journey',
      };
  }
}

interface ComparisonRow {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  hint?: string;
  freeText: string | null; // null => grey dot (Not included)
  journeyText: string;
  journeyCheck?: boolean;
}

const COMPARISON_ROWS: ComparisonRow[] = [
  {
    icon: 'calendar-outline',
    label: 'Duration',
    freeText: 'Up to 7 days',
    journeyText: '30 days',
  },
  {
    icon: 'layers-outline',
    label: 'Cards for each of\nyou',
    hint: 'to send your partner',
    freeText: '7',
    journeyText: '30',
  },
  {
    icon: 'sparkles-outline',
    label: 'Fresh cards',
    hint: 'never the same card twice',
    freeText: 'Starter set',
    journeyText: 'Every\njourney',
    journeyCheck: true,
  },
  {
    icon: 'shield-outline',
    label: 'Deflects',
    hint: 'pass on a card, no pressure',
    freeText: '1',
    journeyText: '5 each',
  },
  {
    icon: 'add-circle-outline',
    label: 'Extra cards',
    hint: 'when you want more',
    freeText: null,
    journeyText: '3 for ₹20',
  },
  {
    icon: 'heart-outline',
    label: 'Connection\nReport',
    hint: '+ a private note for each of you',
    freeText: null,
    journeyText: 'Included',
    journeyCheck: true,
  },
];

export default function FreePlanEndModal({
  visible,
  onClose,
  onSuccess,
  reason = 'manual',
}: FreePlanEndModalProps) {
  const { height: SCREEN_HEIGHT } = useWindowDimensions();

  const [priceLabel, setPriceLabel] = useState<string>('₹299');
  const [planId, setPlanId] = useState<string>('monthly');
  const [productId, setProductId] = useState<string>('soulshuffle_monthly_99');
  const [isProcessing, setIsProcessing] = useState(false);
  const [purchaseSuccess, setPurchaseSuccess] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponError, setCouponError] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    discount_percent: number;
    discounted_price: number;
    original_price: number;
    product_id: string;
  } | null>(null);
  const [customAlert, setCustomAlert] = useState<any>({
    visible: false,
    title: '',
    message: '',
  });

  const preloadedRoomRef = React.useRef<any>(null);
  const preloadedRoomFetchedRef = React.useRef(false);

  // Fetch dynamic active plan config + pre-warm activeRoom & RevenueCat product for instant checkout
  useEffect(() => {
    let isMounted = true;
    const fetchPlanConfig = async () => {
      try {
        const [planRes, roomRes] = await Promise.allSettled([
          api.get('/plans/membership'),
          getActiveRoom(),
        ]);

        if (isMounted && roomRes.status === 'fulfilled') {
          preloadedRoomRef.current = roomRes.value || null;
          preloadedRoomFetchedRef.current = true;
        }

        const activePlans = planRes.status === 'fulfilled' ? planRes.value?.data?.data?.active_plans : null;
        if (isMounted && activePlans && Object.keys(activePlans).length > 0) {
          const list = Object.values(activePlans).filter((p: any) => p?.enabled !== false) as any[];
          const primary = list[0];
          if (primary) {
            if (primary.id) setPlanId(primary.id);
            if (primary.productId) {
              setProductId(primary.productId);
              RevenueCatService.preloadProduct(primary.productId).catch(() => {});
            }
            if (primary.price) setPriceLabel(primary.price);
            else if (primary.price_numeric) setPriceLabel(`₹${primary.price_numeric}`);
          }
        } else if (isMounted) {
          RevenueCatService.preloadProduct(productId).catch(() => {});
        }
      } catch {
        // Fallback to ₹299 / soulshuffle_monthly_99
      }
    };

    if (visible) {
      fetchPlanConfig();
    }
    return () => {
      isMounted = false;
    };
  }, [visible]);

  // Preload coupon product as soon as a coupon is applied so Pay tap is instant
  useEffect(() => {
    if (visible && appliedCoupon?.product_id && appliedCoupon.discount_percent < 100) {
      RevenueCatService.preloadProduct(appliedCoupon.product_id).catch(() => {});
    }
  }, [visible, appliedCoupon]);

  if (!visible) return null;

  const copy = getVariantCopy(reason);

  const triggerHaptic = (style: Haptics.ImpactFeedbackStyle = Haptics.ImpactFeedbackStyle.Light) => {
    try {
      Haptics.impactAsync(style).catch(() => {});
    } catch {}
  };

  const handleDismissToHome = () => {
    triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
    onClose();
    if (reason !== 'room_30_days') {
      try {
        router.navigate('/(tabs)');
      } catch {}
    }
  };

  const effectivePriceLabel = appliedCoupon ? `₹${appliedCoupon.discounted_price}` : priceLabel;
  const effectiveProductId = appliedCoupon?.product_id || productId;

  const handleApplyCoupon = async () => {
    const clean = couponInput.trim().toUpperCase();
    if (!clean) return;
    setCouponLoading(true);
    setCouponError('');
    try {
      const numericBase = Number(String(priceLabel).replace(/[^0-9.]/g, '')) || 299;
      const res = await api.post('/plans/validate-coupon', { code: clean, basePrice: numericBase });
      if (res.data?.data?.valid) {
        setAppliedCoupon(res.data.data);
        triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
      }
    } catch (err: any) {
      setAppliedCoupon(null);
      setCouponError(err.response?.data?.message || 'Invalid coupon code');
    } finally {
      setCouponLoading(false);
    }
  };

  const executePurchase = async (oldRoomIdToLeave?: string | null) => {
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    setIsProcessing(true);

    try {
      // 1. If 100% discount coupon (₹0), bypass Google Play billing directly
      if (appliedCoupon && appliedCoupon.discount_percent >= 100) {
        try {
          await api.post('/store/purchase/membership', {
            planId,
            productId: 'FREE_100_COUPON',
            couponCode: appliedCoupon.code,
            paymentSource: 'coupon_100',
          });
        } catch {}
      } else {
        // 1b. Open Google Play / App Store checkout (autopay vs one-time chosen inside gateway)
        const res = await RevenueCatService.purchaseProduct(effectiveProductId).catch(() => null);
        if (res && res.cancelled) {
          setIsProcessing(false);
          return;
        }

        if (res && (res.alreadySubscribed || (res.error && !res.fallback))) {
          setIsProcessing(false);
          if (res.alreadySubscribed) {
            setCustomAlert({
              visible: true,
              type: 'info',
              title: 'Already Subscribed in Google Play',
              message: "Your device's Google Play account already has an active 30-day journey subscription.",
              cancelText: 'Close',
              confirmText: 'Manage in Play Store',
              onCancel: () => setCustomAlert((prev: any) => ({ ...prev, visible: false })),
              onConfirm: () => {
                setCustomAlert((prev: any) => ({ ...prev, visible: false }));
                Linking.openURL('https://play.google.com/store/account/subscriptions').catch(() => {});
              },
            });
          } else if (res.error && !res.fallback) {
            setCustomAlert({
              visible: true,
              type: 'error',
              title: 'Payment Cancelled or Failed',
              message: res.error,
              confirmText: 'OK',
              onConfirm: () => setCustomAlert((prev: any) => ({ ...prev, visible: false })),
            });
          }
          return;
        }

        // 2. Activate 30-day journey on backend
        try {
          await api.post('/store/purchase/membership', {
            planId,
            productId: effectiveProductId,
            couponCode: appliedCoupon?.code || undefined,
            paymentSource: Platform.OS === 'android' ? 'google_play' : 'apple_store',
          });
        } catch {}
      }

      await AsyncStorage.setItem('@soulshuffle_vip_active', 'true');
      await AsyncStorage.setItem(
        '@soulshuffle_vip_expires_at',
        new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
      );

      // 3. Close old 7-day room (if any) and create a brand-new 30-day room with a new code
      if (oldRoomIdToLeave) {
        await leaveRoom(oldRoomIdToLeave).catch(() => {});
      }
      const newRoom = await createRoom('30_DAYS').catch(() => null);

      // Notify Home screen immediately so new 30-day room & code appear without refresh
      DeviceEventEmitter.emit('app:roomUpdated', newRoom);

      setIsProcessing(false);
      setPurchaseSuccess(false);
      onClose();
      if (onSuccess) {
        onSuccess();
      } else {
        try {
          router.replace('/(tabs)');
        } catch {}
      }
    } catch {
      setIsProcessing(false);
    }
  };

  const handlePurchase = async () => {
    triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
    try {
      const currentRoom = preloadedRoomFetchedRef.current
        ? preloadedRoomRef.current
        : await getActiveRoom().catch(() => null);
      const isRoomAlive =
        currentRoom &&
        currentRoom.status !== 'EXPIRED' &&
        currentRoom.status !== 'COMPLETED' &&
        (!currentRoom.expires_at || new Date(currentRoom.expires_at).getTime() > Date.now());

      if (isRoomAlive && currentRoom.expiry_type === '30_DAYS') {
        setCustomAlert({
          visible: true,
          type: 'info',
          title: '30-Day Journey Already Active',
          message: 'You already have an active 30-day room. You can start a new 30-day journey after this room ends.',
          confirmText: 'OK',
          onConfirm: () => setCustomAlert((prev: any) => ({ ...prev, visible: false })),
        });
        return;
      }

      if (isRoomAlive && currentRoom.expiry_type === '7_DAYS') {
        setCustomAlert({
          visible: true,
          type: 'warning',
          title: 'Replace Current 7-Day Room?',
          message:
            'You currently have an active 7-day room. If you buy the 30-day journey, your current room will be closed and a new 30-day room with a new code will be created.',
          cancelText: 'Cancel',
          confirmText: 'Proceed',
          onCancel: () => setCustomAlert((prev: any) => ({ ...prev, visible: false })),
          onConfirm: () => {
            setCustomAlert((prev: any) => ({ ...prev, visible: false }));
            executePurchase(currentRoom.id);
          },
        });
        return;
      }

      await executePurchase(null);
    } catch {
      await executePurchase(null);
    }
  };

  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={handleDismissToHome}>
      <View style={styles.backdrop}>
        <View style={[styles.modalContainer, { maxHeight: Math.min(SCREEN_HEIGHT * 0.94, 760) }]}>
          {/* Top-right Close (X) */}
          <TouchableOpacity
            onPress={handleDismissToHome}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            style={styles.closeButton}
          >
            <Ionicons name="close" size={18} color="#D4CBD2" />
          </TouchableOpacity>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
            {/* Top Variant Pill + Headline + Subtitle */}
            <View style={styles.headerBlock}>
              <View style={styles.topPill}>
                <Text style={styles.topPillText}>{copy.pill}</Text>
              </View>

              <Text style={styles.headline}>
                {copy.headlineLead}
                <Text style={styles.headlinePink}>{copy.headlinePink}</Text>
                {copy.headlineTail ? (
                  <>
                    {'\n'}
                    {copy.headlineTail}
                  </>
                ) : null}
              </Text>

              <Text style={styles.subtitle}>{copy.subtitle}</Text>
            </View>

            {/* ──────── COMPARISON TABLE (Free game vs Journey) ──────── */}
            <View style={styles.tableCard}>
              {/* Header Row */}
              <View style={styles.tableHeaderRow}>
                <View style={styles.colFeature}>
                  <Text style={styles.thMuted}>What you get</Text>
                </View>
                <View style={styles.colFree}>
                  <Text style={styles.thMutedCenter}>Free game</Text>
                </View>
                <View style={styles.colJourneyHeader}>
                  <LinearGradient
                    colors={['#FF2E7E', '#C8145B']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={styles.journeyHeaderPill}
                  >
                    <Text style={styles.journeyHeaderTitle}>Journey</Text>
                    <Text style={styles.journeyHeaderPrice}>{priceLabel}</Text>
                  </LinearGradient>
                </View>
              </View>

              {/* 6 Comparison Rows */}
              {COMPARISON_ROWS.map((row, idx) => (
                <View
                  key={row.label}
                  style={[styles.tableRow, idx === COMPARISON_ROWS.length - 1 && { borderBottomWidth: 0 }]}
                >
                  <View style={styles.colFeature}>
                    <View style={styles.featureLabelWrap}>
                      <View style={styles.featureIconBox}>
                        <Ionicons name={row.icon} size={14} color="#D97498" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.featureLabel}>{row.label}</Text>
                        {row.hint ? <Text style={styles.featureHint}>{row.hint}</Text> : null}
                      </View>
                    </View>
                  </View>

                  <View style={styles.colFree}>
                    {row.freeText ? (
                      <Text style={styles.freeCellText}>{row.freeText}</Text>
                    ) : (
                      <View style={styles.greyDot} />
                    )}
                  </View>

                  <View style={styles.colJourney}>
                    {row.journeyCheck ? (
                      <View style={styles.journeyCheckWrap}>
                        <Ionicons name="checkmark" size={13} color="#34D399" />
                        <Text style={styles.journeyCellText}>{row.journeyText}</Text>
                      </View>
                    ) : (
                      <Text style={styles.journeyCellText}>{row.journeyText}</Text>
                    )}
                  </View>
                </View>
              ))}
            </View>

            {/* Coupon Code Box */}
            <View style={styles.couponBox}>
              <TextInput
                value={couponInput}
                onChangeText={(t) => {
                  setCouponInput(t.toUpperCase());
                  if (couponError) setCouponError('');
                }}
                placeholder="Have a coupon code?"
                placeholderTextColor="#7A6E76"
                autoCapitalize="characters"
                editable={!appliedCoupon && !couponLoading}
                style={styles.couponInput}
              />
              {appliedCoupon ? (
                <TouchableOpacity
                  onPress={() => {
                    setAppliedCoupon(null);
                    setCouponInput('');
                    setCouponError('');
                  }}
                  style={styles.couponRemoveBtn}
                >
                  <Text style={styles.couponBtnText}>Remove</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  onPress={handleApplyCoupon}
                  disabled={couponLoading || !couponInput.trim()}
                  style={[styles.couponApplyBtn, (!couponInput.trim() || couponLoading) && { opacity: 0.5 }]}
                >
                  <Text style={styles.couponBtnText}>{couponLoading ? '...' : 'Apply'}</Text>
                </TouchableOpacity>
              )}
            </View>
            {couponError ? <Text style={styles.couponErrorText}>{couponError}</Text> : null}
            {appliedCoupon ? (
              <Text style={styles.couponSuccessText}>
                🎉 {appliedCoupon.code} applied ({appliedCoupon.discount_percent}% OFF)
              </Text>
            ) : null}

            {/* Price Line */}
            <Text style={styles.priceSummaryLine}>
              {appliedCoupon ? (
                <>
                  <Text style={styles.strikePrice}>{priceLabel}</Text>{' '}
                  <Text style={styles.priceSummaryBold}>{effectivePriceLabel}</Text>
                </>
              ) : (
                <Text style={styles.priceSummaryBold}>{effectivePriceLabel}</Text>
              )}{' '}
              for your 30-day journey
            </Text>
          </ScrollView>

          {/* Bottom Footer (Button + Trust line + Keep playing free) */}
          <View style={styles.footerBlock}>
            <TouchableOpacity
              onPress={handlePurchase}
              disabled={isProcessing}
              activeOpacity={0.88}
              style={styles.ctaButton}
            >
              <LinearGradient
                colors={['#FF2E7E', '#E11D48']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.ctaGradient}
              >
                {isProcessing ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : purchaseSuccess ? (
                  <>
                    <Ionicons name="checkmark-circle" size={18} color="#FFFFFF" />
                    <Text style={styles.ctaText}>30-day journey started!</Text>
                  </>
                ) : (
                  <Text style={styles.ctaText}>
                    {copy.ctaPrefix} · {effectivePriceLabel}
                  </Text>
                )}
              </LinearGradient>
            </TouchableOpacity>

            <View style={styles.trustRow}>
              <Ionicons name="lock-closed" size={11} color="#34D399" />
              <Text style={styles.trustText}>
                Pay once or set up autopay at checkout · UPI &amp; cards
              </Text>
            </View>

            <TouchableOpacity onPress={handleDismissToHome} activeOpacity={0.7} style={styles.keepFreeBtn}>
              <Text style={styles.keepFreeText}>Keep playing free</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
      <CustomAlertModal
        config={customAlert}
        onClose={() => setCustomAlert((prev: any) => ({ ...prev, visible: false }))}
      />
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 2, 4, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 18,
  },
  modalContainer: {
    width: '100%',
    backgroundColor: '#0E0509',
    borderRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(255, 46, 126, 0.25)',
    overflow: 'hidden',
  },
  closeButton: {
    position: 'absolute',
    top: 14,
    right: 14,
    zIndex: 10,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 22,
    paddingBottom: 10,
  },
  headerBlock: {
    alignItems: 'center',
    paddingHorizontal: 8,
    marginBottom: 16,
  },
  topPill: {
    backgroundColor: 'rgba(255, 46, 126, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 46, 126, 0.28)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    marginBottom: 12,
  },
  topPillText: {
    color: '#FF5C9D',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  headline: {
    color: '#FFFFFF',
    fontSize: 25,
    fontWeight: '900',
    textAlign: 'center',
    lineHeight: 30,
    letterSpacing: -0.4,
    marginBottom: 8,
  },
  headlinePink: {
    color: '#FF2E7E',
    fontWeight: '900',
  },
  subtitle: {
    color: '#A79DA5',
    fontSize: 12.5,
    lineHeight: 18,
    textAlign: 'center',
  },
  // Table
  tableCard: {
    backgroundColor: '#160B10',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.07)',
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 6,
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  thMuted: {
    color: '#9F949C',
    fontSize: 12,
    fontWeight: '600',
  },
  thMutedCenter: {
    color: '#9F949C',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  colFeature: {
    flex: 1.55,
    paddingRight: 6,
  },
  colFree: {
    flex: 0.78,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colJourneyHeader: {
    flex: 0.88,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colJourney: {
    flex: 0.88,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 46, 126, 0.06)',
    borderRadius: 10,
    paddingVertical: 6,
  },
  journeyHeaderPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    alignItems: 'center',
  },
  journeyHeaderTitle: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  journeyHeaderPrice: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 10,
    fontWeight: '700',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.05)',
  },
  featureLabelWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  featureIconBox: {
    width: 24,
    height: 24,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 46, 126, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  featureLabel: {
    color: '#F3EDF1',
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 15,
  },
  featureHint: {
    color: '#8D828A',
    fontSize: 10,
    lineHeight: 13,
    marginTop: 2,
  },
  freeCellText: {
    color: '#A79DA5',
    fontSize: 11.5,
    fontWeight: '600',
    textAlign: 'center',
  },
  greyDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: 'rgba(167, 157, 165, 0.35)',
  },
  journeyCheckWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  journeyCellText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '800',
    textAlign: 'center',
    lineHeight: 14,
  },
  priceSummaryLine: {
    color: '#B6ABB3',
    fontSize: 14,
    textAlign: 'center',
    marginTop: 14,
    marginBottom: 4,
  },
  priceSummaryBold: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
  },
  footerBlock: {
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 16,
  },
  ctaButton: {
    borderRadius: 999,
    overflow: 'hidden',
    shadowColor: '#FF2E7E',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 5,
  },
  ctaGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
  },
  ctaText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  trustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 10,
  },
  trustText: {
    color: '#8E848C',
    fontSize: 11,
  },
  keepFreeBtn: {
    alignItems: 'center',
    paddingVertical: 10,
    marginTop: 2,
  },
  keepFreeText: {
    color: '#A79DA5',
    fontSize: 12.5,
    fontWeight: '700',
  },
  couponBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    backgroundColor: '#160B10',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 46, 126, 0.25)',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  couponInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    paddingVertical: 4,
  },
  couponApplyBtn: {
    backgroundColor: '#FF2E7E',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
  },
  couponRemoveBtn: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  couponBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  couponErrorText: {
    color: '#FB7185',
    fontSize: 11,
    textAlign: 'center',
    marginTop: 5,
  },
  couponSuccessText: {
    color: '#34D399',
    fontSize: 11.5,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 5,
  },
  strikePrice: {
    color: '#8D828A',
    fontSize: 14,
    textDecorationLine: 'line-through',
  },
});
