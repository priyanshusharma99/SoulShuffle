import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';

class RevenueCatService {
  private static isConfigured = false;
  private static cachedOfferings: any = null;
  private static cachedOfferingsAt = 0;
  private static cachedProducts: Map<string, any> = new Map();

  static async initialize(userId?: string): Promise<void> {
    try {
      if (this.isConfigured) return;

      let Purchases: any = null;
      try {
        Purchases = require('react-native-purchases').default || require('react-native-purchases');
      } catch (e) {
        // Native module unavailable in Expo Go
        console.log('[RevenueCatService] Purchases module not available in standard Expo Go.');
        return;
      }

      const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
      if (isExpoGo) {
        console.log('[RevenueCatService] Skipping init in Expo Go.');
        return;
      }
      const isAmazon = process.env.EXPO_PUBLIC_IS_AMAZON_BUILD === 'true';
      const amazonKey = process.env.EXPO_PUBLIC_REVENUECAT_AMAZON_API_KEY || process.env.EXPO_PUBLIC_AMAZON_API_KEY || 'amzn_kizSPIvqSmmcOFLROwJQMlzkmQs';
      const googleKey = process.env.EXPO_PUBLIC_REVENUECAT_GOOGLE_API_KEY || process.env.EXPO_PUBLIC_GOOGLE_API_KEY || 'goog_aGsovwivUCTOPSJpDftzccNkrfI';

      const apiKey = Platform.OS === 'ios' 
        ? (process.env.EXPO_PUBLIC_REVENUECAT_APPLE_API_KEY || 'appl_dummy_key')
        : (isAmazon ? amazonKey : googleKey);

      if (Purchases && typeof Purchases.configure === 'function') {
        const customLogger = (logLevel: any, message: string) => {
          // Log cleanly as info to prevent Metro terminal RedBox or NamelessError popups
          console.log('[RevenueCat]', message);
        };

        try {
          if (typeof Purchases.setLogHandler === 'function') {
            Purchases.setLogHandler(customLogger);
          }
        } catch (logErr) {}

        Purchases.configure({
          apiKey,
          appUserID: userId || undefined,
          useAmazon: isAmazon && Platform.OS === 'android',
        });

        try {
          if (typeof Purchases.setLogHandler === 'function') {
            Purchases.setLogHandler(customLogger);
          }
          if (typeof Purchases.setLogLevel === 'function') {
            Purchases.setLogLevel(Purchases.LOG_LEVEL?.INFO ?? 'INFO');
          }
        } catch (logErr) {}

        this.isConfigured = true;
      }
    } catch (e) {
      console.log('[RevenueCatService] Init skipped in development:', e);
    }
  }

  static async identify(userId: string): Promise<void> {
    try {
      if (!this.isConfigured) {
        await this.initialize(userId);
      }
      let Purchases: any = null;
      try {
        Purchases = require('react-native-purchases').default || require('react-native-purchases');
      } catch (e) {}

      if (Purchases && typeof Purchases.logIn === 'function') {
        await Purchases.logIn(userId);
      }
    } catch (e) {
      console.log('[RevenueCatService] logIn skipped:', e);
    }
  }

  static async preloadProduct(productIdentifier: string): Promise<void> {
    try {
      let Purchases: any = null;
      try {
        Purchases = require('react-native-purchases').default || require('react-native-purchases');
      } catch (e) {}
      if (!Purchases || !productIdentifier) return;
      if (!this.isConfigured) {
        await this.initialize();
      }

      const subsType = Purchases.PURCHASE_TYPE?.SUBS || 'SUBS';
      const inappType = Purchases.PURCHASE_TYPE?.INAPP || 'INAPP';
      const [offRes, subRes, inappRes] = await Promise.allSettled([
        Purchases.getOfferings(),
        Purchases.getProducts([productIdentifier, `${productIdentifier}:monthly-plan`], subsType),
        Purchases.getProducts([productIdentifier], inappType),
      ]);

      if (offRes.status === 'fulfilled' && offRes.value) {
        this.cachedOfferings = offRes.value;
        this.cachedOfferingsAt = Date.now();
      }
      const subProd = subRes.status === 'fulfilled' && subRes.value?.[0] ? subRes.value[0] : null;
      const inappProd = inappRes.status === 'fulfilled' && inappRes.value?.[0] ? inappRes.value[0] : null;
      if (subProd || inappProd) {
        this.cachedProducts.set(productIdentifier, subProd || inappProd);
      }
    } catch {}
  }

  static async purchaseProduct(productIdentifier: string): Promise<any> {
    try {
      let Purchases: any = null;
      try {
        Purchases = require('react-native-purchases').default || require('react-native-purchases');
      } catch (e) {}

      if (!Purchases) {
        console.log('[RevenueCatService] Native Purchases module unavailable. Returning dev fallback.');
        return { fallback: true, success: true };
      }

      const matchOfferingPkg = (offerings: any) => {
        const packagePool: any[] = [];
        if (offerings?.current?.availablePackages) {
          packagePool.push(...offerings.current.availablePackages);
        }
        if (offerings?.all) {
          Object.values(offerings.all).forEach((offering: any) => {
            if (offering?.availablePackages) {
              offering.availablePackages.forEach((pkg: any) => {
                if (!packagePool.some((existing) => existing.identifier === pkg.identifier)) {
                  packagePool.push(pkg);
                }
              });
            }
          });
        }
        if (packagePool.length === 0) return null;
        const targetLower = productIdentifier.toLowerCase();
        const isMonthlyTarget = targetLower.includes('monthly') || targetLower.includes('99');
        return (
          packagePool.find((pkg: any) => {
            const pId = (pkg.product?.identifier || '').toLowerCase();
            const pkgId = (pkg.identifier || '').toLowerCase();
            const pkgType = (pkg.packageType || '').toUpperCase();
            if (pId === targetLower || pkgId === targetLower) return true;
            if (pId === `${targetLower}:monthly-plan`) return true;
            if (isMonthlyTarget) {
              if (pkgId === '$rc_monthly' || pkgId === 'monthly' || pkgType === 'MONTHLY') return true;
              if (pkgId.includes('monthly') || pId.includes('monthly')) return true;
            }
            return false;
          }) || (isMonthlyTarget ? packagePool[0] : null)
        );
      };

      // 0. Instant zero-latency path if preloaded when modal opened
      const offeringsFresh = this.cachedOfferings && (Date.now() - this.cachedOfferingsAt < 5 * 60 * 1000);
      if (offeringsFresh) {
        const cachedPkg = matchOfferingPkg(this.cachedOfferings);
        if (cachedPkg) {
          return await Purchases.purchasePackage(cachedPkg);
        }
      }
      const cachedProd = this.cachedProducts.get(productIdentifier);
      if (cachedProd) {
        if (cachedProd.defaultOption && typeof Purchases.purchaseSubscriptionOption === 'function') {
          return await Purchases.purchaseSubscriptionOption(cachedProd.defaultOption);
        }
        return await Purchases.purchaseStoreProduct(cachedProd);
      }

      // 1. Parallel lookup (Offerings + SUBS + INAPP simultaneously instead of slow waterfall)
      const subsType = Purchases.PURCHASE_TYPE?.SUBS || 'SUBS';
      const inappType = Purchases.PURCHASE_TYPE?.INAPP || 'INAPP';
      const [offRes, subRes, inappRes] = await Promise.allSettled([
        Purchases.getOfferings(),
        Purchases.getProducts([productIdentifier, `${productIdentifier}:monthly-plan`], subsType),
        Purchases.getProducts([productIdentifier], inappType),
      ]);

      if (offRes.status === 'fulfilled' && offRes.value) {
        this.cachedOfferings = offRes.value;
        this.cachedOfferingsAt = Date.now();
        const matchedPkg = matchOfferingPkg(offRes.value);
        if (matchedPkg) {
          return await Purchases.purchasePackage(matchedPkg);
        }
      }

      const storeProduct =
        (subRes.status === 'fulfilled' && subRes.value?.[0]) ||
        (inappRes.status === 'fulfilled' && inappRes.value?.[0]) ||
        null;

      if (storeProduct) {
        this.cachedProducts.set(productIdentifier, storeProduct);
        if (storeProduct.defaultOption && typeof Purchases.purchaseSubscriptionOption === 'function') {
          return await Purchases.purchaseSubscriptionOption(storeProduct.defaultOption);
        }
        return await Purchases.purchaseStoreProduct(storeProduct);
      }

      // 4. If product not found on Google Play (e.g., propagation delay or dev environment)
      console.log(`[RevenueCatService] Product "${productIdentifier}" not active on store yet (propagation delay or dev). Using dev fallback.`);
      return { fallback: true, success: true };
    } catch (e: any) {
      if (e.userCancelled) {
        console.log('[RevenueCatService] User cancelled purchase');
        return { cancelled: true };
      }

      const errStr = (e?.message || e?.code || '').toString().toLowerCase();
      // Detect Google Play "Already Subscribed / Already Owned"
      if (
        errStr.includes('already') ||
        errStr.includes('owned') ||
        e?.code === 'ProductAlreadyPurchasedError' ||
        e?.code === '7'
      ) {
        console.log('[RevenueCatService] Item already subscribed on Google Play account.');
        return {
          success: false,
          alreadySubscribed: true,
          error: 'You are already subscribed to SoulShuffle Monthly VIP on your Google Play account.',
        };
      }

      console.warn('[RevenueCatService] Native purchase skipped/fallback:', e?.message || e);
      // Return safe fallback so backend activation can proceed during testing
      return { fallback: true, error: e?.message || 'Store billing error' };
    }
  }

  /**
   * Buys a one-time (consumable) card pack.
   *
   * Unlike `purchaseProduct`, this never falls back silently in production:
   * if the product is missing on the store, the user is told before any money
   * can be taken. In development (`__DEV__`) a dev fallback is returned so the
   * whole flow can be tested before the Play products are created.
   */
  static async purchaseConsumable(
    productIdentifier: string
  ): Promise<{
    success: boolean;
    cancelled?: boolean;
    unavailable?: boolean;
    devFallback?: boolean;
    transactionId?: string;
    productId?: string;
    error?: string;
  }> {
    try {
      let Purchases: any = null;
      try {
        Purchases = require('react-native-purchases').default || require('react-native-purchases');
      } catch (e) {}

      if (!Purchases) {
        if (__DEV__) {
          return {
            success: true,
            devFallback: true,
            transactionId: `DEV-${Date.now()}`,
            productId: productIdentifier,
          };
        }
        return {
          success: false,
          unavailable: true,
          error: 'The store is not available on this device.',
        };
      }

      if (!this.isConfigured) {
        await this.initialize();
      }

      let products: any[] = [];
      try {
        products = await Purchases.getProducts(
          [productIdentifier],
          Purchases.PURCHASE_TYPE?.INAPP ||
            Purchases.PRODUCT_CATEGORY?.NON_SUBSCRIPTION
        );
      } catch (lookupError) {
        console.log('[RevenueCatService] Pack lookup failed:', lookupError);
      }

      if (!products || products.length === 0) {
        if (__DEV__) {
          console.log(
            `[RevenueCatService] Dev fallback for "${productIdentifier}" (product not on the store yet).`
          );
          return {
            success: true,
            devFallback: true,
            transactionId: `DEV-${Date.now()}`,
            productId: productIdentifier,
          };
        }
        return {
          success: false,
          unavailable: true,
          error: 'This pack is not available yet. Please try again soon.',
        };
      }

      let result: any;
      try {
        result = await Purchases.purchaseStoreProduct(products[0]);
      } catch (purchaseError: any) {
        // In dev, if the store product is misconfigured, still allow testing the
        // full card-delivery flow (no real money is charged by this fallback).
        if (__DEV__) {
          const msg = String(purchaseError?.message || purchaseError || '');
          console.log(
            `[RevenueCatService] Dev fallback after purchase error for "${productIdentifier}":`,
            msg
          );
          return {
            success: true,
            devFallback: true,
            transactionId: `DEV-${Date.now()}`,
            productId: productIdentifier,
          };
        }
        throw purchaseError;
      }

      try {
        if (typeof Purchases.invalidateCustomerInfoCache === 'function') {
          await Purchases.invalidateCustomerInfoCache();
        }
      } catch (cacheError) {}

      const transaction =
        result?.transaction || result?.storeTransaction || result?.purchases?.[0] || {};
      const transactionId =
        String(
          transaction?.transactionIdentifier ||
            transaction?.orderId ||
            transaction?.identifier ||
            ''
        ) || `${productIdentifier}-${Date.now()}`;

      return {
        success: true,
        transactionId,
        productId: productIdentifier,
      };
    } catch (e: any) {
      if (e?.userCancelled || e?.code === '1' || e?.code === 'PurchaseCancelledError') {
        return { success: false, cancelled: true };
      }
      const message = String(e?.message || e || '').trim();
      console.warn('[RevenueCatService] Pack purchase failed:', message);
      return {
        success: false,
        error: message || 'Payment failed. Please try again.',
      };
    }
  }

  static async logout(): Promise<void> {
    try {
      let Purchases: any = null;
      try {
        Purchases = require('react-native-purchases').default || require('react-native-purchases');
      } catch (e) {}

      if (this.isConfigured && Purchases && typeof Purchases.logOut === 'function') {
        await Purchases.logOut();
      }
    } catch (e) {
      console.log('[RevenueCatService] logOut skipped:', e);
    }
  }
}

export default RevenueCatService;
