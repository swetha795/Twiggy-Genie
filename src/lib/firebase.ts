import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { CartSummary, OrderRecord, UserPreferences } from './types';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const googleProvider = new GoogleAuthProvider();

const ALLOWED_ALLERGENS = new Set([
  'peanuts',
  'tree-nuts',
  'dairy',
  'gluten',
  'soy',
  'shellfish',
  'eggs',
]);

function sanitizeAllergens(list: string[]): string[] {
  return Array.from(
    new Set(
      list
        .map((a) => a.trim().toLowerCase())
        .filter((a) => ALLOWED_ALLERGENS.has(a))
    )
  ).slice(0, 15);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{ providerId?: string | null; email?: string | null }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutFirebase() {
  return signOut(auth);
}

/**
 * Safely creates or updates /users/{uid}.
 * Uses getDoc first so existing users call updateDoc with ONLY mutable fields
 * (preserving immutable createdAt, ownerId, and email under firestore.rules).
 */
export async function syncUserProfileToFirestore(
  name: string,
  email: string,
  preferences: UserPreferences
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return;
  const userRef = doc(db, 'users', uid);
  const path = `users/${uid}`;
  const cleanAllergens = sanitizeAllergens(preferences.allergens ?? []);

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        ownerId: uid,
        name: name.slice(0, 80),
        email: email.slice(0, 120),
        dietaryPreference: preferences.dietaryPreference,
        jainOnly: Boolean(preferences.jainOnly),
        allergens: cleanAllergens,
        spicePreference: preferences.spicePreference,
        maxBudgetInr: Math.min(20000, Math.max(50, preferences.maxBudgetInr)),
        deliveryAddress: preferences.deliveryAddress.slice(0, 200),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        name: name.slice(0, 80),
        dietaryPreference: preferences.dietaryPreference,
        jainOnly: Boolean(preferences.jainOnly),
        allergens: cleanAllergens,
        spicePreference: preferences.spicePreference,
        maxBudgetInr: Math.min(20000, Math.max(50, preferences.maxBudgetInr)),
        deliveryAddress: preferences.deliveryAddress.slice(0, 200),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, snapSafeOp(), path);
  }
}

function snapSafeOp(): OperationType {
  return OperationType.WRITE;
}

export async function loadUserProfileFromFirestore(): Promise<Partial<UserPreferences> | null> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return null;
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      dietaryPreference: d.dietaryPreference,
      jainOnly: Boolean(d.jainOnly),
      allergens: Array.isArray(d.allergens) ? sanitizeAllergens(d.allergens) : [],
      spicePreference: d.spicePreference,
      maxBudgetInr: Number(d.maxBudgetInr ?? 500),
      deliveryAddress: String(d.deliveryAddress ?? 'Indiranagar 100ft Rd, Bengaluru'),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Syncs the authenticated user's cart items into /users/{uid}/cart/{dishId}
 * so cart state persists across server restarts and redeployments.
 */
export async function syncCartToFirestore(cart: CartSummary): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return;
  const cartPath = `users/${uid}/cart`;

  try {
    const existingSnap = await getDocs(collection(db, 'users', uid, 'cart'));
    const nextIds = new Set(cart.items.map((i) => i.dish_id));

    // Delete removed cart items
    for (const d of existingSnap.docs) {
      if (!nextIds.has(d.id)) {
        await deleteDoc(doc(db, 'users', uid, 'cart', d.id));
      }
    }

    // Create or update active items (update sends only quantity + updatedAt per rules)
    for (const item of cart.items) {
      const ref = doc(db, 'users', uid, 'cart', item.dish_id);
      const exists = existingSnap.docs.some((d) => d.id === item.dish_id);
      if (exists) {
        await updateDoc(ref, {
          quantity: Math.min(20, Math.max(1, item.quantity)),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          ownerId: uid,
          dishId: item.dish_id,
          restaurantId: item.restaurant_id,
          restaurantName: item.restaurant_name.slice(0, 120),
          dishName: item.dish_name.slice(0, 120),
          unitPriceInr: item.unit_price_inr,
          quantity: Math.min(20, Math.max(1, item.quantity)),
          dietaryType: item.dietary_type,
          isJainFriendly: Boolean(item.is_jain_friendly),
          spiceLevel: item.spice_level,
          allergens: sanitizeAllergens(item.allergens ?? []),
          prepTimeMins: Math.max(1, Math.min(180, item.prep_time_mins)),
          imageUrl: (item.image_url ?? '').slice(0, 240),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, cartPath);
  }
}

export async function loadCartFromFirestore(): Promise<Array<{ dish_id: string; quantity: number }>> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return [];
  const path = `users/${uid}/cart`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'cart'));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        dish_id: String(data.dishId ?? d.id),
        quantity: Math.min(20, Math.max(1, Number(data.quantity ?? 1))),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function mirrorOrderToFirestore(order: OrderRecord): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return;
  const path = `users/${uid}/orders/${order.id}`;
  try {
    const ref = doc(db, 'users', uid, 'orders', order.id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        orderId: order.id,
        ownerId: uid,
        restaurantId: order.restaurant_id,
        restaurantName: order.restaurant_name.slice(0, 120),
        confirmationId: order.confirmation_id,
        subtotalInr: order.subtotal_inr,
        deliveryFeeInr: order.delivery_fee_inr,
        taxInr: order.tax_inr,
        totalInr: order.total_inr,
        deliveryAddress: order.delivery_address.slice(0, 200),
        status: 'PLACED',
        etaMins: Math.min(240, Math.max(1, order.eta_mins)),
        distanceKm: Math.min(100, Math.max(0, order.distance_km)),
        items: order.items.slice(0, 30).map((it) => ({
          dish_id: it.dish_id,
          dish_name: it.dish_name,
          quantity: it.quantity,
          unit_price_inr: it.unit_price_inr,
        })),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Syncs order cancellation or admin status transition to Firestore
 * strictly honoring firestore.rules (customers can only set CANCELLED; admins advance sequentially).
 */
export async function syncOrderStatusToFirestore(
  orderId: string,
  nextStatus: OrderRecord['status'],
  ownerUid?: string
): Promise<void> {
  const currentUid = auth.currentUser?.uid;
  const targetUid = ownerUid ?? currentUid;
  if (!currentUid || !targetUid || !auth.currentUser?.emailVerified) return;
  const path = `users/${targetUid}/orders/${orderId}`;
  try {
    const ref = doc(db, 'users', targetUid, 'orders', orderId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const prevStatus = snap.data().status;
    if (prevStatus === nextStatus || prevStatus === 'DELIVERED' || prevStatus === 'CANCELLED') {
      return;
    }
    await updateDoc(ref, {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    // Expected if a customer tries to mirror simulated server status beyond CANCELLED
    console.warn('Firestore order status sync skipped:', error instanceof Error ? error.message : error);
  }
}

export async function loadOrdersFromFirestore(): Promise<OrderRecord[]> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return [];
  const path = `users/${uid}/orders`;
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'orders'));
    return snap.docs.slice(0, 50).map((d) => {
      const data = d.data();
      return {
        id: String(data.orderId ?? d.id),
        user_id: String(data.ownerId ?? uid),
        restaurant_id: String(data.restaurantId ?? ''),
        restaurant_name: String(data.restaurantName ?? ''),
        confirmation_id: String(data.confirmationId ?? ''),
        items: Array.isArray(data.items) ? data.items : [],
        subtotal_inr: Number(data.subtotalInr ?? 0),
        delivery_fee_inr: Number(data.deliveryFeeInr ?? 0),
        tax_inr: Number(data.taxInr ?? 0),
        total_inr: Number(data.totalInr ?? 0),
        eta_mins: Number(data.etaMins ?? 25),
        distance_km: Number(data.distanceKm ?? 2),
        delivery_address: String(data.deliveryAddress ?? ''),
        status: data.status,
        status_history: [],
        created_at: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : new Date().toISOString(),
        updated_at: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : new Date().toISOString(),
      } as OrderRecord;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
