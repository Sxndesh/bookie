import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { AlertTriangle, WifiOff } from 'lucide-react';
import {
  haversineDistanceKm,
  type AuthResponse,
  type Booking,
  type ConditionPulseStatus,
  type Ground,
  type GroundSlot,
  type SportType,
  type SupportedLang,
  type UserProfile,
} from '../shared/contracts';
import { setAppLanguage } from './i18n';
import {
  bookieApi,
  getOfflineTickets,
  saveOfflineTicket,
  setAuthToken,
  syncOfflineTickets,
} from './lib/api';
import { signOutFirebase } from './lib/firebaseClient';
import { useOnlineStatus } from './hooks/usePWA';
import { LoginGate } from './components/LoginGate';
import { OnboardingModal } from './components/OnboardingModal';
import { Navbar, type ActiveTab } from './components/Navbar';
import { CustomerDrawer } from './components/CustomerDrawer';
import { LanguageSidebar } from './components/LanguageSidebar';
import { AdminLoginModal } from './components/AdminLoginModal';
import { HomeView } from './components/HomeView';
import { VenueSlotView } from './components/VenueSlotView';
import { OpenMatchLobby } from './components/OpenMatchLobby';
import { ToastContainer, type ToastItem } from './components/Toast';

// Lazy-loaded secondary modals & Admin view for fast initial paint
const CheckoutModal = lazy(() =>
  import('./components/CheckoutModal').then((m) => ({ default: m.CheckoutModal }))
);
const ETicketModal = lazy(() =>
  import('./components/ETicketModal').then((m) => ({ default: m.ETicketModal }))
);
const ReportIssueModal = lazy(() =>
  import('./components/ReportIssueModal').then((m) => ({ default: m.ReportIssueModal }))
);
const AdminDashboard = lazy(() => import('./components/AdminDashboard'));

const DEFAULT_COORDS = { lat: 12.9716, lng: 77.5946 };

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function BookieShell() {
  const qc = useQueryClient();
  const isOnline = useOnlineStatus();

  const [signedIn, setSignedIn] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [selectedGround, setSelectedGround] = useState<Ground | null>(null);
  const [selectingGroundId, setSelectingGroundId] = useState<string | null>(null);
  const [selectedSport, setSelectedSport] = useState<string>('All');
  const [rawSearch, setRawSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  // Auto-detected location state
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number }>(DEFAULT_COORDS);
  const [locationLabel, setLocationLabel] = useState('Bengaluru');

  // Google Maps Quota Banner (Case A Demo Key)
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  const [currentLang, setCurrentLang] = useState<SupportedLang>(
    () => (localStorage.getItem('bookie_lang') as SupportedLang) || 'en'
  );

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [langSidebarOpen, setLangSidebarOpen] = useState(false);
  const [adminLoginOpen, setAdminLoginOpen] = useState(false);
  const [issueModalOpen, setIssueModalOpen] = useState(false);

  const [checkoutDraft, setCheckoutDraft] = useState<{
    ground: Ground;
    dateIST: string;
    sport: SportType;
    selectedSlots: GroundSlot[];
  } | null>(null);
  const [activeTicket, setActiveTicket] = useState<{
    booking: Booking;
    showEmail?: boolean;
    emailSent?: boolean;
  } | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  // Restore persisted HttpOnly session cookie across page reloads without triggering 401 console noise
  useEffect(() => {
    let active = true;
    bookieApi
      .getSession()
      .then((res) => {
        if (!active) return;
        if (res.authenticated && res.me) {
          qc.setQueryData(['me'], res.me);
          setSignedIn(true);
        }
      })
      .catch(() => {
        // Offline or network error — fall back to LoginGate
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, [qc]);

  // Listen for Google Maps quota exhaustion events
  useEffect(() => {
    const handler = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handler);
    return () => window.removeEventListener('gmp-quota-exceeded', handler);
  }, []);

  // 350ms debounced search for both local and live Google Places stadium search
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(rawSearch.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [rawSearch]);

  // Automatic geolocation detection
  const detectUserLocation = useCallback(
    (showToastOnResult: boolean = false) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        return;
      }
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          setUserCoords({ lat, lng });
          try {
            const { location } = await bookieApi.reverseGeocode(lat, lng);
            const label =
              location.area && location.area !== location.city
                ? `${location.area}, ${location.city}`
                : location.city;
            setLocationLabel(label);
            if (showToastOnResult) {
              pushToast('success', `Location detected: ${label}`);
            }
          } catch {
            setLocationLabel('Near You');
          }
        },
        () => {
          if (showToastOnResult) {
            pushToast(
              'info',
              'Location access denied. Showing grounds near Bengaluru — search any city or stadium above!'
            );
          }
        },
        { enableHighAccuracy: false, timeout: 7000, maximumAge: 300_000 }
      );
    },
    [pushToast]
  );

  // Trigger automatic location detection as soon as user signs in
  useEffect(() => {
    if (signedIn) {
      detectUserLocation(false);
    }
  }, [signedIn, detectUserLocation]);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => bookieApi.getMe(),
    enabled: signedIn,
    staleTime: 30_000,
  });

  // Sync language from user profile once loaded
  useEffect(() => {
    if (meQuery.data?.user.preferredLang) {
      setCurrentLang(meQuery.data.user.preferredLang);
      setAppLanguage(meQuery.data.user.preferredLang);
    }
  }, [meQuery.data?.user.preferredLang]);

  // Local seeded/bookable grounds
  const localGroundsQuery = useQuery({
    queryKey: ['grounds', selectedSport, debouncedSearch],
    queryFn: () => bookieApi.listGrounds(selectedSport, debouncedSearch),
    enabled: signedIn,
    staleTime: 60_000,
  });

  // Live Google Maps Places: Nearby sports grounds based on auto-detected location
  const nearbyPlacesQuery = useQuery({
    queryKey: [
      'places-nearby',
      userCoords.lat.toFixed(2),
      userCoords.lng.toFixed(2),
      selectedSport,
    ],
    queryFn: () => bookieApi.getNearbyPlaces(userCoords.lat, userCoords.lng, selectedSport),
    enabled: signedIn && debouncedSearch.length < 2 && !mapsQuotaExceeded,
    staleTime: 5 * 60_000,
  });

  // Live Google Maps Places: Text search for stadiums/locations (e.g. "Nehru Stadium")
  const searchPlacesQuery = useQuery({
    queryKey: [
      'places-search',
      debouncedSearch,
      userCoords.lat.toFixed(2),
      userCoords.lng.toFixed(2),
    ],
    queryFn: () => bookieApi.searchPlaces(debouncedSearch, userCoords.lat, userCoords.lng),
    enabled: signedIn && debouncedSearch.length >= 2 && !mapsQuotaExceeded,
    staleTime: 5 * 60_000,
  });

  // Merge and deduplicate local + Google Places grounds cleanly, sorted nearest-first
  const displayedGrounds = useMemo(() => {
    const localList = (localGroundsQuery.data?.grounds || []).map((g) => ({
      ...g,
      distanceKm: haversineDistanceKm(
        userCoords.lat,
        userCoords.lng,
        g.coordinates.lat,
        g.coordinates.lng
      ),
    }));

    const placeList =
      debouncedSearch.length >= 2
        ? searchPlacesQuery.data?.grounds || []
        : nearbyPlacesQuery.data?.grounds || [];

    const seenKeys = new Set<string>();
    const merged: Ground[] = [];

    // When searching (e.g. "Nehru Stadium"), prioritize live Google Maps results first
    const primary = debouncedSearch.length >= 2 ? placeList : localList;
    const secondary = debouncedSearch.length >= 2 ? localList : placeList;

    for (const g of [...primary, ...secondary]) {
      const dedupeKey = g.placeId || g.name.toLowerCase().trim();
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      merged.push(g);
    }

    if (debouncedSearch.length < 2) {
      merged.sort((a, b) => a.distanceKm - b.distanceKm);
    }
    return merged;
  }, [
    localGroundsQuery.data?.grounds,
    nearbyPlacesQuery.data?.grounds,
    searchPlacesQuery.data?.grounds,
    debouncedSearch,
    userCoords.lat,
    userCoords.lng,
  ]);

  const myBookingsQuery = useQuery({
    queryKey: ['my-bookings'],
    queryFn: async () => {
      const res = await bookieApi.getMyBookings();
      syncOfflineTickets(res.bookings);
      return res;
    },
    enabled: signedIn,
    staleTime: 15_000,
  });

  const openMatchesQuery = useQuery({
    queryKey: ['open-matches'],
    queryFn: () => bookieApi.listOpenMatches(),
    enabled: signedIn && activeTab === 'open-matches',
    staleTime: 30_000,
  });

  const handleAuthSuccess = async (auth: AuthResponse) => {
    setAuthToken(auth.token);
    setSignedIn(true);
    await qc.invalidateQueries();
  };

  const handleAdminAuthenticated = async (auth: AuthResponse) => {
    setAuthToken(auth.token);
    setAdminLoginOpen(false);
    setActiveTab('admin');
    setSelectedGround(null);
    await qc.invalidateQueries({ queryKey: ['me'] });
    pushToast('success', 'Admin Dashboard unlocked.');
  };

  const handleSignOut = async () => {
    try {
      await bookieApi.logout();
    } catch {
      // Ignore network/expired-token errors while signing out locally
    }
    setAuthToken(null);
    await signOutFirebase();
    setSignedIn(false);
    setDrawerOpen(false);
    setLangSidebarOpen(false);
    setAdminLoginOpen(false);
    setSelectedGround(null);
    setActiveTab('home');
    qc.clear();
  };

  const handleChangeLang = async (lang: SupportedLang) => {
    setCurrentLang(lang);
    setAppLanguage(lang);
    const user = meQuery.data?.user;
    if (user?.isProfileComplete && user.fullName && user.phone) {
      try {
        await bookieApi.updateProfile({
          fullName: user.fullName,
          phone: user.phone,
          preferredLang: lang,
        });
        void qc.invalidateQueries({ queryKey: ['me'] });
      } catch {
        // Local language stays updated even if offline
      }
    }
  };

  const handleSelectGround = async (ground: Ground) => {
    if (ground.source === 'google_places' && ground.placeId) {
      setSelectingGroundId(ground.id);
      try {
        const { ground: persisted } = await bookieApi.selectPlaceGround({
          placeId: ground.placeId,
          name: ground.name,
          city: ground.city,
          area: ground.area,
          address: ground.address,
          lat: ground.coordinates.lat,
          lng: ground.coordinates.lng,
          distanceKm: ground.distanceKm,
          sportTypes: ground.sportTypes,
          pricePerHour: ground.pricePerHour,
          amenities: ground.amenities,
          imageUrl: ground.imageUrl,
          rating: ground.rating,
          userRatingCount: ground.userRatingCount,
          googleMapsUri: ground.googleMapsUri,
        });
        setSelectedGround(persisted);
      } catch (err) {
        pushToast('error', (err as Error).message || 'Could not open stadium slots.');
      } finally {
        setSelectingGroundId(null);
      }
      return;
    }
    setSelectedGround(ground);
  };

  const handleUpdateCondition = async (groundId: string, status: ConditionPulseStatus) => {
    try {
      await bookieApi.postConditionPulse(groundId, status);
      pushToast('success', 'Ground condition pulse updated for local players.');
      await qc.invalidateQueries({ queryKey: ['grounds'] });
    } catch (err) {
      pushToast('error', (err as Error).message || 'Could not update condition pulse.');
    }
  };

  const handleJoinWaitlist = async (groundId: string, slotId: string) => {
    try {
      const res = await bookieApi.joinWaitlist(groundId, slotId);
      pushToast(
        'success',
        `Added to waitlist (Position #${res.position}). We'll alert you if it opens!`
      );
      await qc.invalidateQueries({ queryKey: ['slots', groundId] });
    } catch (err) {
      pushToast('error', (err as Error).message || 'Could not join waitlist.');
    }
  };

  const handleBookingConfirmed = (booking: Booking, emailSent?: boolean) => {
    saveOfflineTicket(booking);
    setCheckoutDraft(null);
    setActiveTicket({ booking, showEmail: false, emailSent: Boolean(emailSent) });
    pushToast('success', `Booking ${booking.id} confirmed! Pay Cash at the ground counter.`);
    void qc.invalidateQueries({ queryKey: ['slots'] });
    void qc.invalidateQueries({ queryKey: ['my-bookings'] });
    void qc.invalidateQueries({ queryKey: ['me'] });
    void qc.invalidateQueries({ queryKey: ['open-matches'] });
  };

  const handleCancelBooking = async (booking: Booking) => {
    setCancellingId(booking.id);
    try {
      const res = await bookieApi.cancelBooking(booking.id);
      const wlNote =
        res.notifiedWaitlistCount > 0
          ? ` Notified ${res.notifiedWaitlistCount} waitlisted player(s).`
          : '';
      pushToast('info', `Booking ${booking.id} cancelled and slot reopened.${wlNote}`);
      await qc.invalidateQueries({ queryKey: ['my-bookings'] });
      await qc.invalidateQueries({ queryKey: ['slots'] });
      await qc.invalidateQueries({ queryKey: ['me'] });
      await qc.invalidateQueries({ queryKey: ['open-matches'] });
    } catch (err) {
      pushToast('error', (err as Error).message || 'Could not cancel booking.');
    } finally {
      setCancellingId(null);
    }
  };

  const handleJoinOpenMatch = async (bookingId: string) => {
    try {
      await bookieApi.joinOpenMatch(bookingId);
      pushToast('success', 'You joined the match! See you on the ground.');
      await qc.invalidateQueries({ queryKey: ['open-matches'] });
    } catch (err) {
      pushToast('error', (err as Error).message || 'Could not join open match.');
    }
  };

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-[#F2F5F9] flex items-center justify-center">
        <div className="text-center space-y-2">
          <span className="font-display text-3xl font-extrabold tracking-tight text-[#DC354B]">
            bookie
          </span>
          <p className="text-xs text-[#6B7280]">Restoring your session...</p>
        </div>
      </div>
    );
  }

  if (!signedIn) {
    return <LoginGate onAuthSuccess={handleAuthSuccess} />;
  }

  const userProfile: UserProfile = meQuery.data?.user || {
    uid: '',
    email: '',
    emailVerified: true,
    fullName: 'Player',
    phone: '',
    preferredLang: currentLang,
    isProfileComplete: true,
    createdAt: '',
    updatedAt: '',
  };

  const isAdmin = Boolean(meQuery.data?.isAdmin);
  const bookingsList = myBookingsQuery.data?.bookings || getOfflineTickets();

  return (
    <div className="min-h-screen bg-[#F2F5F9] flex flex-col">
      {/* Case A: Sticky Google Maps Daily Quota Exceeded Banner */}
      {mapsQuotaExceeded && (
        <div
          role="alert"
          className="sticky top-0 z-50 bg-[#FEF3C7] border-b border-[#F59E0B] px-4 py-2.5 text-center text-xs font-medium text-[#92400E] flex items-center justify-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 text-[#B45309]" />
          <span>
            This app&apos;s Google Maps demo key has hit its daily free quota. You can still book local grounds, or upgrade to your own Google Cloud project key.
          </span>
        </div>
      )}

      <Navbar
        user={userProfile}
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          setSelectedGround(null);
        }}
        searchQuery={rawSearch}
        onSearchChange={setRawSearch}
        currentLang={currentLang}
        onOpenLanguageSidebar={() => setLangSidebarOpen(true)}
        onOpenDrawer={() => setDrawerOpen(true)}
      />

      {/* Offline Banner */}
      {!isOnline && (
        <div className="bg-[#FEF3C7] border-b border-[#FCD34D] px-4 py-2 text-center text-xs font-semibold text-[#92400E] flex items-center justify-center gap-2">
          <WifiOff className="w-3.5 h-3.5" />
          <span>Offline Mode — Open your Menu Slidebar to display cached Gate E-Tickets.</span>
        </div>
      )}

      <main className="flex-1">
        {activeTab === 'home' && !selectedGround && (
          <HomeView
            grounds={displayedGrounds}
            isLoading={localGroundsQuery.isLoading && nearbyPlacesQuery.isLoading}
            isSearchingPlaces={searchPlacesQuery.isFetching}
            error={localGroundsQuery.error ? (localGroundsQuery.error as Error).message : null}
            selectedSport={selectedSport}
            onSelectSport={setSelectedSport}
            searchQuery={rawSearch}
            onSearchChange={setRawSearch}
            userCoords={userCoords}
            lang={currentLang}
            selectingGroundId={selectingGroundId}
            onSelectGround={handleSelectGround}
            onUpdateCondition={handleUpdateCondition}
          />
        )}

        {activeTab === 'home' && selectedGround && (
          <VenueSlotView
            ground={selectedGround}
            lang={currentLang}
            onBack={() => setSelectedGround(null)}
            onProceedCheckout={(draft) => setCheckoutDraft(draft)}
            onJoinWaitlist={handleJoinWaitlist}
          />
        )}

        {activeTab === 'open-matches' && (
          <OpenMatchLobby
            matches={openMatchesQuery.data?.openMatches || []}
            isLoading={openMatchesQuery.isLoading}
            onJoinMatch={handleJoinOpenMatch}
          />
        )}

        {activeTab === 'admin' && isAdmin && (
          <Suspense
            fallback={
              <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
                <div className="h-64 rounded-2xl skeleton-shimmer" />
              </div>
            }
          >
            <AdminDashboard onToast={pushToast} />
          </Suspense>
        )}
      </main>

      <footer className="border-t border-[#EEEEEE] bg-white py-5 px-4 sm:px-6 text-xs text-[#6B7280]">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-display font-extrabold text-[#DC354B] text-sm">bookie</span>
            <span>·</span>
            <span>Community Sports Ground Booking · {locationLabel}</span>
          </div>
          <span>Cash Pay at Ground · Real-Time Slot Availability</span>
        </div>
      </footer>

      {/* First-Time Onboarding Modal (if profile incomplete) */}
      {meQuery.data && !meQuery.data.user.isProfileComplete && (
        <OnboardingModal
          user={meQuery.data.user}
          onComplete={() => {
            pushToast('success', 'Welcome to bookie! Your player profile is ready.');
            void qc.invalidateQueries({ queryKey: ['me'] });
          }}
        />
      )}

      {/* Dedicated Separate Left-Side Indian Regional Language Slidebar */}
      <LanguageSidebar
        open={langSidebarOpen}
        onClose={() => setLangSidebarOpen(false)}
        currentLang={currentLang}
        onSelectLang={handleChangeLang}
      />

      {/* Right-Side Three-Horizontal-Lines Menu & Profile Slidebar */}
      <CustomerDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        user={userProfile}
        isAdmin={isAdmin}
        dailyFreeHoursUsed={meQuery.data?.dailyFreeHoursUsed || 0}
        dailyFreeHoursLimit={meQuery.data?.dailyFreeHoursLimit || 2}
        bookings={bookingsList}
        isLoadingBookings={myBookingsQuery.isLoading}
        currentLang={currentLang}
        onOpenLanguageSidebar={() => setLangSidebarOpen(true)}
        onViewTicket={(booking) => {
          setDrawerOpen(false);
          setActiveTicket({ booking, showEmail: false });
        }}
        onViewEmailPreview={(booking) => {
          setDrawerOpen(false);
          setActiveTicket({ booking, showEmail: true });
        }}
        onCancelBooking={handleCancelBooking}
        cancellingId={cancellingId}
        onOpenReportIssue={() => setIssueModalOpen(true)}
        onRequestAdminDashboard={() => {
          if (isAdmin) {
            setActiveTab('admin');
            setSelectedGround(null);
          } else {
            setAdminLoginOpen(true);
          }
        }}
        onSignOut={handleSignOut}
      />

      {/* Admin Email & Password Login Modal */}
      {adminLoginOpen && (
        <AdminLoginModal
          onClose={() => setAdminLoginOpen(false)}
          onAdminAuthenticated={handleAdminAuthenticated}
        />
      )}

      {/* Lazy-Loaded Modals */}
      <Suspense fallback={null}>
        {checkoutDraft && (
          <CheckoutModal
            ground={checkoutDraft.ground}
            dateIST={checkoutDraft.dateIST}
            sport={checkoutDraft.sport}
            selectedSlots={checkoutDraft.selectedSlots}
            user={userProfile}
            onClose={() => setCheckoutDraft(null)}
            onConfirmed={handleBookingConfirmed}
          />
        )}

        {activeTicket && (
          <ETicketModal
            booking={activeTicket.booking}
            initialShowEmail={activeTicket.showEmail}
            initialEmailSent={activeTicket.emailSent}
            onClose={() => setActiveTicket(null)}
            onEmailSent={(updated, delivered) => {
              saveOfflineTicket(updated);
              setActiveTicket((prev) =>
                prev ? { ...prev, booking: updated, emailSent: delivered } : null
              );
              if (delivered) {
                pushToast('success', 'Booking confirmation receipt sent to your email inbox!');
              }
              void qc.invalidateQueries({ queryKey: ['my-bookings'] });
            }}
          />
        )}

        {issueModalOpen && (
          <ReportIssueModal
            grounds={displayedGrounds}
            onClose={() => setIssueModalOpen(false)}
            onSuccess={() =>
              pushToast('success', 'Thank you! Ground issue submitted to the caretaker team.')
            }
          />
        )}
      </Suspense>

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((item) => item.id !== id))}
      />
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BookieShell />
    </QueryClientProvider>
  );
}
