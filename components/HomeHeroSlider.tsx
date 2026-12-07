import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { Asset } from 'expo-asset';
import { LinearGradient } from 'expo-linear-gradient';

export const HOME_HERO_SLIDES = [
  require('@/assets/images/home_slide_1.webp'),
  require('@/assets/images/home_slide_2.webp'),
  require('@/assets/images/home_slide_3.webp'),
  require('@/assets/images/home_slide_4.webp'),
  require('@/assets/images/home_slide_5.webp'),
  require('@/assets/images/home_slide_6.webp'),
  require('@/assets/images/home_slide_7.webp'),
  require('@/assets/images/home_slide_8.webp'),
];

const SLIDE_INTERVAL_MS = 20000;

export default function HomeHeroSlider() {
  const [activeIndex, setActiveIndex] = useState(0);
  const fadeAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Asset.loadAsync(HOME_HERO_SLIDES).catch(() => {});
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      Animated.timing(fadeAnim, {
        toValue: 0.35,
        duration: 280,
        useNativeDriver: true,
      }).start(() => {
        setActiveIndex((prev) => (prev + 1) % HOME_HERO_SLIDES.length);
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 380,
          useNativeDriver: true,
        }).start();
      });
    }, SLIDE_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [fadeAnim]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: fadeAnim }]}>
        <ExpoImage
          source={HOME_HERO_SLIDES[activeIndex]}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={0}
          cachePolicy="memory-disk"
        />
      </Animated.View>
      <LinearGradient
        colors={['transparent', 'rgba(14, 6, 9, 0.72)']}
        style={styles.bottomGradient}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bottomGradient: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 110,
  },
});
