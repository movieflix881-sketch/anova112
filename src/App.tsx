// @ts-nocheck
import React, { Suspense, lazy, useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigationType } from "react-router-dom";
import { readHomeScrollY } from "./lib/homeCache";
import { Navigation } from "./components/Navigation";
import { TopProgress } from "./components/TopProgress";
import { PagePreloader } from "./components/PagePreloader";
import { Footer } from "./components/Footer";
import { Home } from "./pages/Home";
import { AnimeAiChat } from "./components/AnimeAiChat";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { useAppStore } from "./store";
import { syncComments, trackUserLogin, trackUserHeartbeat, trackUserLogout } from "./lib/firebaseSync";
import { useAuthSession } from "./lib/authSession";
import { isAiAssistantEnabled } from "./lib/api";

const Landing = lazy(() => import("./pages/Landing").then((m) => ({ default: m.Landing })));
const Search = lazy(() => import("./pages/Search").then((m) => ({ default: m.Search })));
const Detail = lazy(() => import("./pages/Detail").then((m) => ({ default: m.Detail })));
const Watch = lazy(() => import("./pages/Watch").then((m) => ({ default: m.Watch })));
const Download = lazy(() => import("./pages/Download").then((m) => ({ default: m.Download })));
const Profile = lazy(() => import("./pages/Profile").then((m) => ({ default: m.Profile })));
const Discover = lazy(() => import("./pages/Discover").then((m) => ({ default: m.Discover })));
const Network = lazy(() => import("./pages/Network").then((m) => ({ default: m.Network })));
const Admin = lazy(() => import("./pages/Admin").then((m) => ({ default: m.Admin })));
const MoviesShell = lazy(() => import("./movies/MoviesShell").then((m) => ({ default: m.MoviesShell })));
const CartoonShell = lazy(() => import("./cartoon/CartoonShell").then((m) => ({ default: m.CartoonShell })));

function AppSyncWrapper({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const authSession = useAuthSession();

  useEffect(() => {
    // 1. Live Sync Comments from Firebase RTDB
    const unsubscribe = syncComments((comments) => {
      useAppStore.getState().setComments(comments);
    });

    return () => {
      if (typeof unsubscribe === "function") {
        unsubscribe();
      }
    };
  }, []);

  useEffect(() => {
    const firebaseEmail = authSession.user?.email ? authSession.user.email.trim().toLowerCase() : "";
    const legacyEmail = !authSession.user && localStorage.getItem("isLoggedIn") === "true"
      ? (localStorage.getItem("userEmail") || "").trim().toLowerCase()
      : "";
    const email = firebaseEmail || legacyEmail;

    if (email) {
      // Load user profile & sync lists (preserving existing users/${sanitizeEmail(email)} path)
      trackUserLogin(email, authSession.uid || undefined).then(() => {
        useAppStore.getState().loadUserFirebaseData(email);
      });

      // Periodic online heartbeat
      trackUserHeartbeat(email, location.pathname);
      const interval = setInterval(() => {
        trackUserHeartbeat(email, location.pathname);
      }, 15000);

      return () => {
        clearInterval(interval);
        trackUserLogout();
      };
    } else {
      // Guest online tracking
      trackUserHeartbeat("", location.pathname);
      const interval = setInterval(() => {
        trackUserHeartbeat("", location.pathname);
      }, 15000);

      return () => {
        clearInterval(interval);
        trackUserLogout();
      };
    }
  }, [location.pathname, authSession.firebaseReady, authSession.uid, authSession.user?.email]);

  return <>{children}</>;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();

  useEffect(() => {
    const isHomeRoute = pathname === "/" || pathname === "/home";
    if (isHomeRoute && navigationType === "POP") {
      const savedY = readHomeScrollY();
      if (savedY > 0) {
        const raf = requestAnimationFrame(() => {
          window.scrollTo({ top: savedY, left: 0, behavior: "instant" as ScrollBehavior });
        });
        return () => cancelAnimationFrame(raf);
      }
    }
    window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
  }, [pathname, navigationType]);
  return null;
}

function MainLayout() {
  const location = useLocation();
  const isLanding = location.pathname === "/landing";
  const isMoviesRoute = location.pathname.startsWith("/movies");
  const isDownloadRoute = location.pathname.startsWith("/download/");
  const [aiEnabled, setAiEnabled] = React.useState<boolean>(() => isAiAssistantEnabled());

  useEffect(() => {
    const syncAi = () => setAiEnabled(isAiAssistantEnabled());
    window.addEventListener("anova_ai_enabled_changed", syncAi);
    window.addEventListener("anova_content_settings_changed", syncAi);
    window.addEventListener("storage", syncAi);
    return () => {
      window.removeEventListener("anova_ai_enabled_changed", syncAi);
      window.removeEventListener("anova_content_settings_changed", syncAi);
      window.removeEventListener("storage", syncAi);
    };
  }, []);

  return (
    <div className="min-h-screen bg-bg text-white selection:bg-primary selection:text-black flex flex-col justify-between w-full max-w-full">
      <PagePreloader />
      <TopProgress />
      {!isLanding && !isMoviesRoute && !isDownloadRoute && <Navigation />}
      <main className={isLanding || isMoviesRoute || isDownloadRoute ? "flex-1 w-full max-w-full" : "pb-12 pt-20 flex-1 w-full max-w-full"}>
        <ErrorBoundary>
          <Suspense fallback={<div className="min-h-screen bg-[#060a14]" aria-hidden="true" />}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/home" element={<Home />} />
              <Route path="/landing" element={<Landing />} />
              <Route path="/search" element={<Search />} />
              <Route path="/discover" element={<Discover />} />
              <Route path="/network" element={<Network />} />
              <Route path="/network/:networkId" element={<Network />} />
              <Route path="/library" element={<Navigate to="/profile" replace />} />
              <Route path="/anime/:id" element={<Detail />} />
              <Route path="/watch/:id" element={<Watch />} />
              <Route path="/download/:animeId/:episodeId" element={<Download />} />
              <Route path="/profile" element={<Profile />} />
              <Route path="/admin" element={<Admin />} />
              <Route path="/movies/*" element={<MoviesShell />} />
              <Route path="/cartoon/*" element={<CartoonShell />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </main>
      {aiEnabled && !isMoviesRoute && !isDownloadRoute && (
        <ErrorBoundary compact>
          <AnimeAiChat />
        </ErrorBoundary>
      )}
      {!isMoviesRoute && <Footer />}
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <AppSyncWrapper>
        <MainLayout />
      </AppSyncWrapper>
    </BrowserRouter>
  );
}
