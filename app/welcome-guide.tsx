import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Dimensions,
  StyleSheet,
  StatusBar,
  NativeSyntheticEvent,
  NativeScrollEvent,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Image as ExpoImage } from 'expo-image';
import { Asset } from 'expo-asset';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

// Bundled KB-compressed high-quality WebP couple photography assets
const ONBOARDING_IMAGES = [
  require('@/assets/images/onboarding_1.webp'),
  require('@/assets/images/onboarding_2.webp'),
  require('@/assets/images/onboarding_3.webp'),
  require('@/assets/images/onboarding_4.webp'),
  require('@/assets/images/onboarding_5.webp'),
];

interface Slide {
  id: string;
  tag: string;
  titleLine1: string;
  titleLine2Highlight?: string;
  highlightOnLine1?: string;
  subtitle: string;
  image: any;
}

const SLIDES: Slide[] = [
  {
    id: 'for-two',
    tag: '01 • FOR THE TWO OF YOU',
    titleLine1: 'Play Together.',
    highlightOnLine1: 'Grow',
    titleLine2Highlight: 'Closer.',
    subtitle:
      'A fun card game for couples. Some cards make you laugh, some help you truly understand each other.',
    image: ONBOARDING_IMAGES[0],
  },
  {
    id: 'send-card',
    tag: '02 • SEND A CARD',
    titleLine1: 'Send a',
    highlightOnLine1: 'Card',
    subtitle:
      'Pick a card from your deck, add a personal note if you like, and send it to your partner.',
    image: ONBOARDING_IMAGES[1],
  },
  {
    id: 'complete-deflect',
    tag: '03 • NO PRESSURE',
    titleLine1: 'Complete or',
    highlightOnLine1: 'Deflect',
    subtitle:
      "Do the card and your partner confirms it's done. Not feeling it? Play a Deflect card to pass.",
    image: ONBOARDING_IMAGES[2],
  },
  {
    id: 'start-free',
    tag: '04 • FREE TO PLAY',
    titleLine1: 'Start',
    highlightOnLine1: 'Free',
    subtitle: 'Play free games as often as you like. No payment details needed.',
    image: ONBOARDING_IMAGES[3],
  },
  {
    id: 'private-room',
    tag: '05 • PRIVATE ROOM',
    titleLine1: 'Your First Card',
    highlightOnLine1: 'Is',
    titleLine2Highlight: 'Waiting',
    subtitle:
      'Share your room code with your partner. The moment they join, your first game begins.',
    image: ONBOARDING_IMAGES[4],
  },
];

export default function WelcomeGuide() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const isFromMenu =
    from === 'menu' || from === 'settings' || from === 'home' || from === 'sidebar' || from === 'dares';

  const [currentIndex, setCurrentIndex] = useState(0);
  const [assetsReady, setAssetsReady] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  // Guarantee all 5 images are decoded/loaded before showing intro slides
  useEffect(() => {
    let mounted = true;
    Asset.loadAsync(ONBOARDING_IMAGES)
      .catch(() => {})
      .finally(() => {
        if (mounted) setAssetsReady(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const triggerHaptic = (style: Haptics.ImpactFeedbackStyle = Haptics.ImpactFeedbackStyle.Light) => {
    try {
      Haptics.impactAsync(style).catch(() => {});
    } catch {}
  };

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offsetX = event.nativeEvent.contentOffset.x;
      const page = Math.round(offsetX / SCREEN_WIDTH);
      if (page !== currentIndex && page >= 0 && page < SLIDES.length) {
        setCurrentIndex(page);
      }
    },
    [currentIndex]
  );

  const scrollToSlide = (index: number) => {
    triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
    scrollRef.current?.scrollTo({
      x: index * SCREEN_WIDTH,
      animated: true,
    });
    setCurrentIndex(index);
  };

  const handleNext = () => {
    if (currentIndex < SLIDES.length - 1) {
      scrollToSlide(currentIndex + 1);
    } else {
      handleComplete();
    }
  };

  const handleComplete = async () => {
    triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
    try {
      await AsyncStorage.setItem('hasSeenWelcomeGuide', 'true');
    } catch {}

    if (isFromMenu && router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)');
    }
  };

  const photoHeight = Math.min(Math.max(SCREEN_HEIGHT * 0.42, 290), 370);
  const isLastSlide = currentIndex === SLIDES.length - 1;

  if (!assetsReady) {
    return (
      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={[styles.container, styles.loaderCenter]}>
        <StatusBar barStyle="light-content" />
        <ActivityIndicator size="large" color="#FF296D" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.container}>
      <StatusBar barStyle="light-content" />

      {/* Top Header (Matches PDF) */}
      <View style={styles.topBar}>
        <View style={styles.brandRow}>
          <Ionicons name="infinite" size={24} color="#FF296D" />
          <Text style={styles.brandText}>
            Soul<Text style={{ color: '#FF296D' }}>Shuffle</Text>
          </Text>
        </View>

        {!isLastSlide ? (
          <TouchableOpacity onPress={handleComplete} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
            <Text style={styles.skipText}>Skip</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 32 }} />
        )}
      </View>

      {/* Paged 5-Slide Carousel */}
      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={handleScroll}
        scrollEventThrottle={16}
        style={{ flex: 1 }}
      >
        {SLIDES.map((slide, idx) => (
          <View key={slide.id} style={[styles.slide, { width: SCREEN_WIDTH }]}>
            <View style={styles.slideContent}>
              {/* Hero Photo Card */}
              <View style={[styles.photoCard, { height: photoHeight }]}>
                <ExpoImage
                  source={slide.image}
                  style={styles.photo}
                  contentFit="cover"
                  transition={0}
                  cachePolicy="memory-disk"
                />
                <LinearGradient
                  colors={['transparent', 'rgba(11, 5, 8, 0.78)']}
                  style={styles.photoGradient}
                />

                {/* Slide-specific floating UI overlay matching PDF */}
                {idx === 0 && (
                  <View style={styles.dualTiltRow}>
                    <View style={[styles.tiltCard, styles.tiltCardLeft]}>
                      <View style={[styles.catBadge, { backgroundColor: 'rgba(20, 48, 45, 0.95)' }]}>
                        <Text style={[styles.catBadgeText, { color: '#5EEAD4' }]}>Play &amp; Silly</Text>
                      </View>
                      <Text style={styles.tiltCardTitle} numberOfLines={2}>
                        First to Laugh
                      </Text>
                    </View>

                    <View style={[styles.tiltCard, styles.tiltCardRight]}>
                      <View style={[styles.catBadge, { backgroundColor: 'rgba(54, 41, 78, 0.95)' }]}>
                        <Text style={[styles.catBadgeText, { color: '#C4B5FD' }]}>Know Me</Text>
                      </View>
                      <Text style={styles.tiltCardTitle} numberOfLines={2}>
                        Story Swap
                      </Text>
                    </View>
                  </View>
                )}

                {idx === 1 && (
                  <View style={styles.sendOverlayCard}>
                    <View style={styles.sendOverlayTopRow}>
                      <View style={styles.flirtyPill}>
                        <Text style={styles.flirtyPillText}>Flirty &amp; Romantic</Text>
                      </View>
                      <Text style={styles.respondTimeText}>24h to respond</Text>
                    </View>
                    <Text style={styles.sendCardTitle}>Love Letter Live</Text>
                  </View>
                )}

                {idx === 2 && (
                  <View style={styles.actionOverlayRow}>
                    <View style={[styles.actionOverlayPill, styles.completeOverlayPill]}>
                      <View style={styles.completeIconCircle}>
                        <Ionicons name="checkmark" size={14} color="#FFFFFF" />
                      </View>
                      <Text style={styles.actionOverlayText}>Complete</Text>
                    </View>

                    <View style={[styles.actionOverlayPill, styles.deflectOverlayPill]}>
                      <Ionicons name="shield" size={20} color="#A78BFA" />
                      <Text style={styles.actionOverlayText}>Deflect</Text>
                    </View>
                  </View>
                )}

                {idx === 3 && (
                  <View style={styles.freeOverlayCard}>
                    <View style={styles.freeIconCircle}>
                      <Ionicons name="infinite" size={20} color="#FF296D" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.freeCardTitle}>Free games</Text>
                      <Text style={styles.freeCardSub}>Play again anytime</Text>
                    </View>
                    <View style={styles.freeBadge}>
                      <Text style={styles.freeBadgeText}>FREE</Text>
                    </View>
                  </View>
                )}
              </View>

              {/* Step Pill & Typography */}
              <View style={styles.textSection}>
                <View style={styles.tagPill}>
                  <Text style={styles.tagPillText}>{slide.tag}</Text>
                </View>

                <Text style={styles.title}>
                  {slide.titleLine1}{' '}
                  {slide.highlightOnLine1 ? (
                    <Text style={{ color: '#FF296D' }}>{slide.highlightOnLine1}</Text>
                  ) : null}
                  {slide.titleLine2Highlight ? (
                    <Text style={{ color: '#FF296D' }}>{`\n${slide.titleLine2Highlight}`}</Text>
                  ) : null}
                </Text>

                <Text style={styles.subtitle}>{slide.subtitle}</Text>
              </View>
            </View>
          </View>
        ))}
      </ScrollView>

      {/* Footer Navigation */}
      <View style={styles.footer}>
        <View style={styles.dots}>
          {SLIDES.map((s, i) => (
            <TouchableOpacity
              key={s.id}
              onPress={() => scrollToSlide(i)}
              style={[styles.dot, i === currentIndex ? styles.activeDot : styles.inactiveDot]}
            />
          ))}
        </View>

        <TouchableOpacity onPress={handleNext} activeOpacity={0.88} style={styles.mainBtn}>
          <LinearGradient
            colors={['#FF296D', '#E11D48']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.mainBtnGradient}
          >
            <Text style={styles.mainBtnText}>
              {isLastSlide ? 'Start Our Game' : 'Next'}
            </Text>
            <Ionicons name="arrow-forward" size={16} color="#FFFFFF" />
          </LinearGradient>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0B0508',
  },
  loaderCenter: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: 10,
    paddingBottom: 14,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandText: {
    fontSize: 19,
    fontWeight: '900',
    letterSpacing: -0.3,
    color: '#FFFFFF',
  },
  skipText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FF296D',
  },
  slide: {
    flex: 1,
    justifyContent: 'center',
  },
  slideContent: {
    paddingHorizontal: 22,
    justifyContent: 'center',
  },
  photoCard: {
    width: '100%',
    borderRadius: 24,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'flex-end',
    marginBottom: 24,
    borderWidth: 1,
    borderColor: 'rgba(255, 41, 109, 0.25)',
    backgroundColor: '#160B10',
  },
  photo: {
    ...StyleSheet.absoluteFill,
    width: '100%',
    height: '100%',
  },
  photoGradient: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 150,
  },
  // Slide 1 tilted cards
  dualTiltRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 16,
  },
  tiltCard: {
    flex: 1,
    backgroundColor: 'rgba(18, 9, 14, 0.92)',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 41, 109, 0.4)',
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  tiltCardLeft: {
    transform: [{ rotate: '-3deg' }],
  },
  tiltCardRight: {
    transform: [{ rotate: '3deg' }],
  },
  catBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    marginBottom: 8,
  },
  catBadgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  tiltCardTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    lineHeight: 20,
  },
  // Slide 2 card
  sendOverlayCard: {
    margin: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 18,
    backgroundColor: 'rgba(26, 12, 18, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(255, 41, 109, 0.35)',
  },
  sendOverlayTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  flirtyPill: {
    backgroundColor: '#FF296D',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  flirtyPillText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  respondTimeText: {
    color: '#FF296D',
    fontSize: 12,
    fontWeight: '700',
  },
  sendCardTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  // Slide 3 dual pills
  actionOverlayRow: {
    flexDirection: 'row',
    gap: 10,
    margin: 14,
  },
  actionOverlayPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 16,
    borderWidth: 1.2,
  },
  completeOverlayPill: {
    backgroundColor: 'rgba(20, 48, 38, 0.88)',
    borderColor: 'rgba(52, 211, 153, 0.5)',
  },
  completeIconCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#34D399',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deflectOverlayPill: {
    backgroundColor: 'rgba(52, 34, 78, 0.88)',
    borderColor: 'rgba(167, 139, 250, 0.5)',
  },
  actionOverlayText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  // Slide 4 free badge card
  freeOverlayCard: {
    margin: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 18,
    backgroundColor: 'rgba(26, 12, 18, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(255, 41, 109, 0.35)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  freeIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 41, 109, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  freeCardTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  freeCardSub: {
    color: '#A19BA3',
    fontSize: 12,
    marginTop: 2,
  },
  freeBadge: {
    backgroundColor: '#FF296D',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
  },
  freeBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  // Text section
  textSection: {
    paddingHorizontal: 2,
  },
  tagPill: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(255, 41, 109, 0.14)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
    marginBottom: 12,
  },
  tagPillText: {
    color: '#FF296D',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '900',
    letterSpacing: -0.5,
    lineHeight: 35,
    marginBottom: 10,
  },
  subtitle: {
    color: '#A19BA3',
    fontSize: 14,
    lineHeight: 21,
    fontWeight: '400',
  },
  // Footer
  footer: {
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 22,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dot: {
    height: 6,
    borderRadius: 3,
  },
  activeDot: {
    width: 22,
    backgroundColor: '#FF296D',
  },
  inactiveDot: {
    width: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  mainBtn: {
    borderRadius: 16,
    overflow: 'hidden',
    shadowColor: '#FF296D',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 4,
  },
  mainBtnGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 22,
    paddingVertical: 13,
  },
  mainBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
});
