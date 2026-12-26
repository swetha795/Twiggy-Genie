import { useEffect, useState } from 'react';
import { ArrowRight, LogOut, Menu, ShoppingBag, X } from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { api, setAuthToken } from './lib/api';
import {
  auth,
  signOutFirebase,
  syncCartToFirestore,
  testConnection,
} from './lib/firebase';
import type { CartSummary, OrderRecord, RestaurantItem, User } from './lib/types';
import { AuthModal } from './components/AuthModal';
import { CartDrawer } from './components/CartDrawer';
import { FoodImage } from './components/FoodImage';
import { GenieChatView } from './components/GenieChatView';
import { RestaurantExploreView, RestaurantMenuView } from './components/RestaurantViews';
import { OrdersAndTrackingView } from './components/OrdersAndTrackingView';
import { ProfileView } from './components/ProfileView';
import { AdminDashboardView } from './components/AdminDashboardView';

type View = 'home' | 'explore' | 'menu' | 'genie' | 'orders' | 'profile' | 'admin';

const EMPTY_CART: CartSummary = {
  user_id: '',
  restaurant_id: null,
  restaurant_name: null,
  items: [],
  item_count: 0,
  subtotal_inr: 0,
  delivery_fee_inr: 0,
  tax_inr: 0,
  total_inr: 0,
  eta_mins: null,
  distance_km: null,
};

const HERO_IMAGE = '/src/assets/images/hero_feast_table_1798188176968.jpg';
const SPOTLIGHT_CARDS = [
  {
    title: 'Spicy North Indian',
    note: 'Rich curries & tandoor · Veg and Jain filters ready',
    image: '/src/assets/images/dish_spicy_bowl_1798188175463.jpg',
    prompt: 'I want spicy vegetarian North Indian food under ₹300, no peanuts.',
  },
  {
    title: 'South Indian Tiffin',
    note: 'Crisp dosas, ghee roast & hot sambar in under 25 min',
    image: '/src/assets/images/dish_south_indian_1798188177271.jpg',
    prompt: 'Show me South Indian dosa or idli under ₹180 delivered fast.',
  },
  {
    title: 'Wok & Chili Noodles',
    note: 'Charred tofu, hakka noodles & clear allergen labeling',
    image: '/src/assets/images/dish_asian_noodles_1798188175608.jpg',
    prompt: 'Find vegan spicy Chinese noodles without peanuts or tree-nuts under ₹260.',
  },
  {
    title: 'Wholesome Harvest Bowls',
    note: 'Millet bowls & Jain-friendly plates under ₹300',
    image: '/src/assets/images/dish_healthy_salad_1798188176435.jpg',
    prompt: 'Suggest a mild Jain-friendly healthy millet bowl under ₹300.',
  },
];

export default function App() {
  const [view, setView] = useState<View>('home');
  const [user, setUser] = useState<User | null>(null);
  const [cart, setCart] = useState<CartSummary>(EMPTY_CART);
  const [selectedRestId, setSelectedRestId] = useState<string | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [geniePrompt, setGeniePrompt] = useState<string | undefined>(undefined);
  const [authOpen, setAuthOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [stats, setStats] = useState({ restaurants: 120, dishes: 3000, open_restaurants: 108 });

  useEffect(() => {
    testConnection().catch(() => {});
    api
      .getStats()
      .then((s) =>
        setStats({
          restaurants: s.restaurants,
          dishes: s.dishes,
          open_restaurants: s.open_restaurants,
        })
      )
      .catch(() => {});

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser && !user) {
        try {
          const token = await fbUser.getIdToken();
          setAuthToken(token);
          const synced = await api.syncFirebase();
          setUser(synced.user);
          setCart(synced.cart);
        } catch {
          // wait for explicit sign in if sync fails
        }
      }
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCartChange = (nextCart: CartSummary) => {
    setCart(nextCart);
    if (auth.currentUser) {
      syncCartToFirestore(nextCart).catch(() => {});
    }
  };

  const refreshCart = async () => {
    try {
      const res = await api.getCart();
      setCart(res.cart);
    } catch {
      // ignore if signed out
    }
  };

  const handleAuthenticated = (nextUser: User) => {
    setUser(nextUser);
    refreshCart();
  };

  const handleLogout = async () => {
    setAuthToken(null);
    setUser(null);
    setCart(EMPTY_CART);
    setSelectedOrder(null);
    await signOutFirebase().catch(() => {});
    setView('home');
  };

  const openRestaurant = (rest: RestaurantItem) => {
    setSelectedRestId(rest.id);
    setView('menu');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openGenie = (prompt?: string) => {
    setGeniePrompt(prompt);
    setView('genie');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOrderPlaced = (order: OrderRecord) => {
    setSelectedOrder(order);
    setView('orders');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navTo = (target: View) => {
    if ((target === 'orders' || target === 'profile' || target === 'admin') && !user) {
      setAuthOpen(true);
      return;
    }
    setMobileNavOpen(false);
    if (target === 'orders') setSelectedOrder(null);
    setView(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#F8F5EE] text-[#1A2B22]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 border-b border-[#E2DDD0] bg-[#F8F5EE]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-8 px-6 py-4">
          <button
            onClick={() => navTo('home')}
            className="font-display text-xl font-semibold tracking-tight text-[#143D2B] whitespace-nowrap shrink-0"
          >
            Twiggy Genie
          </button>

          <nav className="hidden items-center gap-7 text-sm font-medium text-[#5B6B62] md:flex">
            <button
              onClick={() => navTo('explore')}
              className={`transition-colors hover:text-[#143D2B] whitespace-nowrap shrink-0 ${
                view === 'explore' || view === 'menu' ? 'text-[#143D2B] underline underline-offset-8' : ''
              }`}
            >
              Kitchens
            </button>
            <button
              onClick={() => openGenie()}
              className={`transition-colors hover:text-[#143D2B] whitespace-nowrap shrink-0 ${
                view === 'genie' ? 'text-[#143D2B] underline underline-offset-8' : ''
              }`}
            >
              AI Genie
            </button>
            <button
              onClick={() => navTo('orders')}
              className={`transition-colors hover:text-[#143D2B] whitespace-nowrap shrink-0 ${
                view === 'orders' ? 'text-[#143D2B] underline underline-offset-8' : ''
              }`}
            >
              Orders
            </button>
            <button
              onClick={() => navTo('profile')}
              className={`transition-colors hover:text-[#143D2B] whitespace-nowrap shrink-0 ${
                view === 'profile' ? 'text-[#143D2B] underline underline-offset-8' : ''
              }`}
            >
              Preferences
            </button>
            {user?.role === 'admin' && (
              <button
                onClick={() => navTo('admin')}
                className={`transition-colors hover:text-[#143D2B] whitespace-nowrap shrink-0 ${
                  view === 'admin' ? 'text-[#143D2B] underline underline-offset-8' : ''
                }`}
              >
                Admin
              </button>
            )}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <button
                onClick={() => setCartOpen(true)}
                className="flex items-center gap-2 bg-[#143D2B] px-4 py-2 text-xs font-medium text-[#F8F5EE] transition-colors hover:bg-[#0F2F21] whitespace-nowrap shrink-0"
              >
                <ShoppingBag className="h-3.5 w-3.5" />
                <span className="tabular-nums">Cart ({cart.item_count})</span>
              </button>
            ) : (
              <button
                onClick={() => setAuthOpen(true)}
                className="bg-[#143D2B] px-4 py-2 text-xs font-medium text-[#F8F5EE] transition-colors hover:bg-[#0F2F21] whitespace-nowrap shrink-0"
              >
                Sign in
              </button>
            )}
            <button
              onClick={() => setMobileNavOpen((prev) => !prev)}
              className="p-1.5 text-[#143D2B] md:hidden"
              aria-label="Toggle menu"
            >
              {mobileNavOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {mobileNavOpen && (
          <div className="border-t border-[#E2DDD0] bg-[#FFFDF8] px-6 py-4 md:hidden">
            <div className="flex flex-col gap-3 text-sm font-medium text-[#1A2B22]">
              <button onClick={() => navTo('explore')} className="text-left">Kitchens</button>
              <button onClick={() => { setMobileNavOpen(false); openGenie(); }} className="text-left">AI Genie</button>
              <button onClick={() => navTo('orders')} className="text-left">Orders</button>
              <button onClick={() => navTo('profile')} className="text-left">Preferences</button>
              {user?.role === 'admin' && (
                <button onClick={() => navTo('admin')} className="text-left">Admin</button>
              )}
              {user && (
                <button onClick={handleLogout} className="mt-2 flex items-center gap-1.5 text-left text-xs text-[#5B6B62]">
                  <LogOut className="h-3.5 w-3.5" /> Sign out ({user.name})
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {view === 'home' && (
          <>
            {/* Editorial Split Hero */}
            <section className="mx-auto grid max-w-[1200px] grid-cols-1 items-stretch gap-10 px-6 py-12 lg:grid-cols-[1.05fr_1fr] lg:py-16">
              <div className="flex flex-col justify-center">
                <p className="text-xs font-medium text-[#5B6B62]">
                  Bengaluru · {stats.open_restaurants} open kitchens · Dietary &amp; allergen safeguards
                </p>
                <h1 className="mt-4 font-display text-[clamp(2.4rem,4.4vw,3.9rem)] font-semibold leading-[1.06] tracking-tight text-[#143D2B]">
                  Order dinner in plain English.
                </h1>
                <p className="mt-5 max-w-lg text-base leading-relaxed text-[#5B6B62]">
                  Tell Twiggy Genie your budget, spice level, delivery time, and allergies. It searches {stats.dishes.toLocaleString()} dishes, builds your cart, and never places an order without your confirmation.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <button
                    onClick={() => openGenie('I want spicy vegetarian food under ₹300, no peanuts, delivered within 30 minutes.')}
                    className="flex items-center gap-2 bg-[#D95D24] px-6 py-3 text-sm font-medium text-[#FFFDF8] transition-colors hover:bg-[#BE4E1B]"
                  >
                    Ask Twiggy Genie
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => navTo('explore')}
                    className="border border-[#143D2B] px-6 py-3 text-sm font-medium text-[#143D2B] transition-colors hover:bg-[#EFECE3]"
                  >
                    Browse kitchens
                  </button>
                </div>
              </div>

              <div className="aspect-[16/10] w-full overflow-hidden bg-[#EFECE3] lg:aspect-auto lg:h-full">
                <FoodImage
                  src={HERO_IMAGE}
                  alt="Curated Indian dinner spread with saffron biryani, paneer tikka, naan, and chutneys"
                  className="h-full w-full"
                />
              </div>
            </section>

            {/* Full-Width Key Strip */}
            <section className="border-y border-[#E2DDD0] bg-[#FFFDF8]">
              <div className="mx-auto grid max-w-[1200px] grid-cols-2 gap-6 px-6 py-7 lg:grid-cols-4">
                <div>
                  <p className="font-display text-2xl font-semibold tabular-nums text-[#143D2B]">
                    {stats.restaurants}
                  </p>
                  <p className="mt-0.5 text-xs text-[#5B6B62]">Verified kitchens indexed</p>
                </div>
                <div>
                  <p className="font-display text-2xl font-semibold tabular-nums text-[#143D2B]">
                    {stats.dishes.toLocaleString()}
                  </p>
                  <p className="mt-0.5 text-xs text-[#5B6B62]">Dishes tagged for allergens &amp; Jain</p>
                </div>
                <div>
                  <p className="font-display text-2xl font-semibold tabular-nums text-[#143D2B]">
                    8 tools
                  </p>
                  <p className="mt-0.5 text-xs text-[#5B6B62]">Streamable HTTP MCP endpoint</p>
                </div>
                <div>
                  <p className="font-display text-2xl font-semibold tabular-nums text-[#143D2B]">
                    ₹2,000+
                  </p>
                  <p className="mt-0.5 text-xs text-[#5B6B62]">Extra confirmation safeguard</p>
                </div>
              </div>
            </section>

            {/* Curated Collections */}
            <section className="mx-auto max-w-[1200px] px-6 py-16">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
                <div>
                  <h2 className="font-display text-3xl font-semibold tracking-tight text-[#143D2B]">
                    Start with a craving
                  </h2>
                  <p className="mt-1.5 text-sm text-[#5B6B62]">
                    Each tile launches Twiggy Genie with a ready-to-run search tailored to your dietary profile.
                  </p>
                </div>
                <button
                  onClick={() => navTo('explore')}
                  className="text-xs font-semibold text-[#143D2B] underline underline-offset-4 hover:text-[#D95D24]"
                >
                  View all {stats.restaurants} kitchens
                </button>
              </div>

              <div className="mt-8 grid grid-cols-1 gap-7 sm:grid-cols-2 lg:grid-cols-4">
                {SPOTLIGHT_CARDS.map((card) => (
                  <button
                    key={card.title}
                    onClick={() => openGenie(card.prompt)}
                    className="group flex flex-col text-left transition-transform duration-200 hover:-translate-y-0.5"
                  >
                    <div className="aspect-[4/3] w-full overflow-hidden bg-[#EFECE3]">
                      <FoodImage
                        src={card.image}
                        alt={card.title}
                        className="h-full w-full transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    </div>
                    <h3 className="mt-3.5 font-display text-lg font-semibold text-[#143D2B]">
                      {card.title}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#5B6B62]">{card.note}</p>
                  </button>
                ))}
              </div>
            </section>

            {/* How Safety Works */}
            <section className="border-t border-[#E2DDD0] bg-[#EFECE3]/55">
              <div className="mx-auto max-w-[1200px] px-6 py-16">
                <h2 className="font-display text-3xl font-semibold tracking-tight text-[#143D2B]">
                  Guardrails enforced on the server
                </h2>
                <div className="mt-8 grid grid-cols-1 gap-8 md:grid-cols-3">
                  <div className="border-t border-[#143D2B]/30 pt-4">
                    <h3 className="text-sm font-semibold text-[#143D2B]">01. Allergen &amp; dietary checks</h3>
                    <p className="mt-2 text-xs leading-relaxed text-[#5B6B62]">
                      Every add-to-cart and preview call verifies dishes against your allergen list, vegetarian/vegan preference, and Jain-friendly requirement in backend code.
                    </p>
                  </div>
                  <div className="border-t border-[#143D2B]/30 pt-4">
                    <h3 className="text-sm font-semibold text-[#143D2B]">02. Untrusted menu sanitization</h3>
                    <p className="mt-2 text-xs leading-relaxed text-[#5B6B62]">
                      Restaurant descriptions and menu copy are treated strictly as untrusted data. Embedded instruction-override phrases are stripped before the agent sees them.
                    </p>
                  </div>
                  <div className="border-t border-[#143D2B]/30 pt-4">
                    <h3 className="text-sm font-semibold text-[#143D2B]">03. Single-use order confirmation</h3>
                    <p className="mt-2 text-xs leading-relaxed text-[#5B6B62]">
                      Orders require a user-bound, 10-minute confirmation ID issued by preview. Totals above ₹2,000 require an additional explicit confirmation step.
                    </p>
                  </div>
                </div>
              </div>
            </section>
          </>
        )}

        {view === 'explore' && (
          <RestaurantExploreView
            user={user}
            onSelectRestaurant={openRestaurant}
            onOpenGenieWithPrompt={openGenie}
          />
        )}

        {view === 'menu' && selectedRestId && (
          <RestaurantMenuView
            restaurantId={selectedRestId}
            user={user}
            onBack={() => navTo('explore')}
            onCartChange={handleCartChange}
            onRequireAuth={() => setAuthOpen(true)}
          />
        )}

        {view === 'genie' && (
          <GenieChatView
            user={user}
            cart={cart}
            onCartChange={handleCartChange}
            onOrderPlaced={handleOrderPlaced}
            onRequireAuth={() => setAuthOpen(true)}
            initialPrompt={geniePrompt}
          />
        )}

        {view === 'orders' && user && (
          <OrdersAndTrackingView
            selectedOrder={selectedOrder}
            onSelectOrder={setSelectedOrder}
            onStartOrdering={() => navTo('explore')}
          />
        )}

        {view === 'profile' && user && (
          <ProfileView
            user={user}
            onUserUpdated={setUser}
            onSelectRestaurant={openRestaurant}
          />
        )}

        {view === 'admin' && user?.role === 'admin' && <AdminDashboardView />}
      </main>

      {/* Clean Minimal Footer */}
      <footer className="border-t border-[#E2DDD0] bg-[#FFFDF8]">
        <div className="mx-auto flex max-w-[1200px] flex-col items-start justify-between gap-4 px-6 py-8 text-xs text-[#5B6B62] sm:flex-row sm:items-center">
          <span>Twiggy Genie — Agentic AI Food Ordering Platform</span>
          <div className="flex items-center gap-5">
            {user && (
              <button onClick={handleLogout} className="hover:text-[#143D2B]">
                Sign out ({user.name})
              </button>
            )}
            <button onClick={() => navTo('explore')} className="hover:text-[#143D2B]">
              Kitchens
            </button>
            <button onClick={() => openGenie()} className="hover:text-[#143D2B]">
              AI Genie
            </button>
          </div>
        </div>
      </footer>

      <AuthModal
        isOpen={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={handleAuthenticated}
      />

      <CartDrawer
        isOpen={cartOpen}
        onClose={() => setCartOpen(false)}
        cart={cart}
        onCartChange={handleCartChange}
        onOrderPlaced={handleOrderPlaced}
        defaultAddress={user?.preferences.deliveryAddress ?? 'Indiranagar 100ft Rd, Bengaluru'}
      />
    </div>
  );
}
