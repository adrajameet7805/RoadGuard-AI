import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { motion, MotionConfig } from "framer-motion";
import { AlertTriangle, Eye, EyeOff, Info, Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useAuth } from "@/hooks/useAuth";
import { ApiError } from "@/lib/api";
import { isSafeRedirectPath } from "@/lib/auth";

const inputClass =
  "h-10 w-full rounded-sm border border-line-strong bg-elevated px-3 text-sm text-fg placeholder:text-muted focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/40";

function formatLockCountdown(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, "0")}s`;
  return `${secs}s`;
}

function DetectionIllustration() {
  return (
    <figure className="rounded-md border border-line bg-card/80 p-4">
      <svg
        viewBox="0 0 460 190"
        className="w-full"
        role="img"
        aria-label="Illustrative animation of two vehicles approaching and triggering collision overlap and sudden speed drop rules"
      >
        <rect width="460" height="190" rx="10" fill="rgb(var(--c-bg))" />
        {/* Road surface */}
        <rect x="0" y="106" width="460" height="84" fill="rgb(var(--c-elevated))" />
        <line
          x1="0"
          y1="148"
          x2="460"
          y2="148"
          stroke="rgb(var(--c-border-strong))"
          strokeWidth="2"
          strokeDasharray="16 14"
        />

        {/* Vehicle A box */}
        <g className="motion-reduce:animate-none">
          <animateTransform
            attributeName="transform"
            type="translate"
            values="0 0;128 0;128 0;0 0"
            keyTimes="0;0.5;0.9;1"
            dur="7s"
            repeatCount="indefinite"
          />
          <rect x="34" y="122" width="70" height="24" rx="5" fill="rgb(var(--c-primary))" />
          <rect
            x="28"
            y="116"
            width="82"
            height="36"
            rx="4"
            fill="none"
            strokeWidth="2"
            stroke="rgb(var(--c-success))"
          >
            <animate
              attributeName="stroke"
              values="rgb(16 185 129);rgb(16 185 129);rgb(239 68 68);rgb(239 68 68)"
              keyTimes="0;0.46;0.52;1"
              dur="7s"
              repeatCount="indefinite"
            />
          </rect>
        </g>

        {/* Vehicle B box */}
        <g className="motion-reduce:animate-none">
          <animateTransform
            attributeName="transform"
            type="translate"
            values="0 0;-128 0;-128 0;0 0"
            keyTimes="0;0.5;0.9;1"
            dur="7s"
            repeatCount="indefinite"
          />
          <rect x="356" y="122" width="70" height="24" rx="5" fill="rgb(var(--c-warning))" />
          <rect
            x="350"
            y="116"
            width="82"
            height="36"
            rx="4"
            fill="none"
            strokeWidth="2"
            stroke="rgb(var(--c-success))"
          >
            <animate
              attributeName="stroke"
              values="rgb(16 185 129);rgb(16 185 129);rgb(239 68 68);rgb(239 68 68)"
              keyTimes="0;0.46;0.52;1"
              dur="7s"
              repeatCount="indefinite"
            />
          </rect>
        </g>

        {/* Rule chips appearing on overlap */}
        <g opacity="0">
          <animate
            attributeName="opacity"
            values="0;0;1;1;0;0"
            keyTimes="0;0.48;0.55;0.88;0.93;1"
            dur="7s"
            repeatCount="indefinite"
          />
          <rect
            x="110"
            y="24"
            width="240"
            height="58"
            rx="8"
            fill="rgb(var(--c-card))"
            stroke="rgb(var(--c-danger))"
            strokeWidth="1.5"
          />
          <text x="126" y="47" fontSize="12" fontFamily="monospace" fill="rgb(var(--c-danger-text))">
            collision_overlap      +45
          </text>
          <text x="126" y="67" fontSize="12" fontFamily="monospace" fill="rgb(var(--c-warning-text))">
            sudden_speed_drop      +25
          </text>
        </g>
      </svg>
      <figcaption className="mt-2.5 text-xs text-muted">
        Illustrative animation — not live footage or measured accuracy.
      </figcaption>
    </figure>
  );
}

export function Login() {
  const { authEnabled, statusChecked, user, sessionExpired, clearSessionExpired, login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const redirectTo = isSafeRedirectPath(searchParams.get("redirect"), "/dashboard");
  const expiredNotice = sessionExpired || searchParams.get("expired") === "1";

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lockSeconds, setLockSeconds] = useState<number>(0);

  // Redirect already authenticated users safely
  useEffect(() => {
    if (statusChecked && authEnabled && user) {
      navigate(redirectTo, { replace: true });
    }
  }, [statusChecked, authEnabled, user, navigate, redirectTo]);

  // Redirect to dashboard when auth feature flag is OFF
  useEffect(() => {
    if (!statusChecked || authEnabled) return;
    const t = window.setTimeout(() => {
      navigate("/dashboard", { replace: true });
    }, 1200);
    return () => window.clearTimeout(t);
  }, [statusChecked, authEnabled, navigate]);

  // Live Retry-After countdown
  useEffect(() => {
    if (lockSeconds <= 0) return;
    const t = window.setInterval(() => {
      setLockSeconds((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [lockSeconds]);

  const handleKeyState = (e: KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === "function") {
      setCapsLock(e.getModifierState("CapsLock"));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || lockSeconds > 0 || !authEnabled) return;

    const u = username.trim();
    if (!u || !password) {
      setErrorMsg("Enter both your username and password.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    clearSessionExpired();
    try {
      await login(u, password, rememberMe);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        let detail = "";
        try {
          const parsed = JSON.parse(err.message);
          if (typeof parsed?.detail === "string") detail = parsed.detail;
        } catch {
          detail = "";
        }

        if (err.status === 429) {
          const waitSecs = err.retryAfter && err.retryAfter > 0 ? err.retryAfter : 60;
          setLockSeconds(waitSecs);
          setErrorMsg(detail || "Too many failed login attempts. Try again later.");
        } else if (err.status === 401) {
          setErrorMsg("Invalid username or password");
        } else if (err.status === 503) {
          setErrorMsg(detail || "Authentication is not configured on the server (check ROADGUARD_AUTH_SECRET).");
        } else {
          setErrorMsg(detail || "Sign in failed. Check that the backend server is reachable and try again.");
        }
      } else {
        setErrorMsg("Could not reach the backend server. Check your connection and try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-screen flex-col bg-bg text-fg lg:flex-row">
        {/* Left brand panel (hidden on mobile) */}
        <aside className="hidden flex-col justify-between border-r border-line bg-sidebar p-10 lg:flex lg:w-1/2">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-md bg-primary-solid">
              <ShieldCheck className="size-5 text-on-solid" aria-hidden="true" />
            </span>
            <div>
              <p className="text-base font-semibold text-fg">RoadGuard AI</p>
              <p className="text-xs text-muted">Explainable road accident detection</p>
            </div>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25 }}
            className="mx-auto flex w-full max-w-lg flex-col gap-6"
          >
            <div className="space-y-2">
              <h1 className="text-2xl font-semibold tracking-tight text-fg">
                Explainable road accident detection
              </h1>
              <p className="text-sm leading-relaxed text-fg-2">
                Review detected incidents, verify snapshots and ~10s H.264 clips, and manage alerts on your local or deployed server.
              </p>
            </div>
            <DetectionIllustration />
          </motion.div>

          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-xs text-muted">
            <span>Built by Meet Adraja · Educational/demonstration system</span>
            <div className="flex items-center gap-4">
              <Link to="/about" className="text-primary-text hover:underline">
                Documentation &amp; License
              </Link>
              <Link to="/" className="hover:text-fg">
                Home
              </Link>
            </div>
          </footer>
        </aside>

        {/* Right login form card */}
        <main className="flex flex-1 flex-col items-center justify-between px-4 py-8 sm:px-8">
          <div className="flex w-full items-center justify-between lg:hidden">
            <Link to="/" className="flex items-center gap-2.5 text-fg">
              <span className="flex size-8 items-center justify-center rounded-md bg-primary-solid">
                <ShieldCheck className="size-4 text-on-solid" aria-hidden="true" />
              </span>
              <span className="text-sm font-semibold">RoadGuard AI</span>
            </Link>
            <Link to="/about" className="text-xs text-primary-text hover:underline">
              Docs
            </Link>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="my-auto w-full max-w-[420px] py-6"
          >
            <Card className="p-6">
              <div className="mb-5">
                <h2 className="text-xl font-semibold text-fg">Sign in</h2>
                <p className="mt-1 text-sm text-fg-2">
                  Enter your operator account credentials to continue.
                </p>
              </div>

              {statusChecked && !authEnabled && (
                <div
                  role="status"
                  className="mb-4 flex items-start gap-2.5 rounded-sm border border-primary/30 bg-primary/10 px-3 py-2.5 text-xs text-fg"
                >
                  <Info className="mt-0.5 size-4 shrink-0 text-primary-text" aria-hidden="true" />
                  <div>
                    <p className="font-medium">Authentication is disabled</p>
                    <p className="mt-0.5 text-fg-2">
                      <code>ROADGUARD_FLAG_AUTH</code> is OFF. Redirecting to the dashboard…{" "}
                      <Link to="/dashboard" className="font-medium text-primary-text hover:underline">
                        Continue now
                      </Link>
                    </p>
                  </div>
                </div>
              )}

              {authEnabled && expiredNotice && !errorMsg && (
                <div
                  role="status"
                  className="mb-4 flex items-start gap-2.5 rounded-sm border border-warning/40 bg-warning/10 px-3 py-2.5 text-xs text-warning-text"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>Your session expired, please sign in again.</span>
                </div>
              )}

              <div aria-live="polite" className="mb-4">
                {(errorMsg || lockSeconds > 0) && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-sm border border-danger/40 bg-danger/10 px-3 py-2.5 text-xs text-danger-text"
                  >
                    <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <div>
                      <p className="font-medium">{errorMsg ?? "Too many failed attempts."}</p>
                      {lockSeconds > 0 && (
                        <p className="mt-0.5 numeric">
                          Try again in <strong>{formatLockCountdown(lockSeconds)}</strong>.
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
                <div>
                  <label htmlFor="login-username" className="mb-1.5 block text-xs font-medium text-fg-2">
                    Username
                  </label>
                  <input
                    id="login-username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    autoFocus
                    disabled={!authEnabled || submitting}
                    className={inputClass}
                    placeholder="operator"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>

                <div>
                  <label htmlFor="login-password" className="mb-1.5 block text-xs font-medium text-fg-2">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      disabled={!authEnabled || submitting}
                      className={`${inputClass} pr-10`}
                      placeholder="Enter your password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onKeyDown={handleKeyState}
                      onKeyUp={handleKeyState}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      aria-pressed={showPassword}
                      className="absolute right-1.5 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-sm text-muted hover:bg-hover hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                      <span className="sr-only">{showPassword ? "Hide password" : "Show password"}</span>
                    </button>
                  </div>
                  {capsLock && (
                    <p role="status" className="mt-1.5 flex items-center gap-1.5 text-xs text-warning-text">
                      <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                      Caps Lock is on
                    </p>
                  )}
                </div>

                <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-2">
                  <input
                    type="checkbox"
                    className="size-4 rounded border-line-strong"
                    checked={rememberMe}
                    disabled={!authEnabled || submitting}
                    onChange={(e) => setRememberMe(e.target.checked)}
                  />
                  <span>Keep me signed in</span>
                </label>

                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={submitting}
                  disabled={!authEnabled || submitting || lockSeconds > 0}
                  className="mt-1 w-full"
                >
                  {submitting ? "Signing in..." : lockSeconds > 0 ? `Locked (${formatLockCountdown(lockSeconds)})` : "Sign in"}
                </Button>
              </form>

              <p className="mt-5 border-t border-line pt-4 text-xs text-muted">
                Forgot your password? Ask your administrator to reset your password.
              </p>
            </Card>
          </motion.div>

          <footer className="text-center text-xs text-muted lg:hidden">
            Built by Meet Adraja · Educational/demonstration system ·{" "}
            <Link to="/about" className="text-primary-text hover:underline">
              Documentation
            </Link>
          </footer>
        </main>
      </div>
    </MotionConfig>
  );
}
