import { Bell, BellOff, BellRing, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  ApiClientError,
  fetchVapidPublicKey,
  registerPushSubscription,
  removePushSubscription,
} from "../lib/api";
import {
  isPushNotificationSupported,
  registerServiceWorker,
  urlBase64ToUint8Array,
} from "../lib/pwa";

interface NotificationOptInProps {
  matchId: string;
  token: string | null;
}

type PushUiState =
  | "unsupported"
  | "denied"
  | "idle"
  | "subscribed"
  | "unconfigured";

export function NotificationOptIn({ matchId, token }: NotificationOptInProps) {
  const [supported] = useState(() => isPushNotificationSupported());
  const [state, setState] = useState<PushUiState>(() => {
    if (!isPushNotificationSupported()) return "unsupported";
    if (typeof Notification !== "undefined" && Notification.permission === "denied") {
      return "denied";
    }
    return "idle";
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!supported) {
      setState("unsupported");
      return;
    }
    if (typeof Notification !== "undefined" && Notification.permission === "denied") {
      setState("denied");
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const reg = await navigator.serviceWorker.getRegistration("/");
        const existing = await reg?.pushManager.getSubscription();
        if (!cancelled && existing) {
          setState("subscribed");
        }
      } catch {
        // Ignore read error
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [supported, matchId]);

  async function handleSubscribe() {
    if (!token || !supported || busy) return;
    if (typeof Notification !== "undefined" && Notification.permission === "denied") {
      setState("denied");
      setMessage("Notifications are blocked in your browser settings.");
      return;
    }

    setBusy(true);
    setMessage(null);
    try {
      const vapid = await fetchVapidPublicKey(token);
      if (!vapid.configured || !vapid.publicKey) {
        setState("unconfigured");
        setMessage("Push notifications are not configured on the server (VAPID keys missing).");
        return;
      }

      const permission =
        Notification.permission === "granted"
          ? "granted"
          : await Notification.requestPermission();

      if (permission === "denied") {
        setState("denied");
        setMessage("Permission denied. Enable notifications in browser settings if you change your mind.");
        return;
      }
      if (permission !== "granted") {
        setState("idle");
        return;
      }

      const reg = await registerServiceWorker();
      if (!reg) {
        setState("unsupported");
        setMessage("Service worker unavailable in this browser.");
        return;
      }

      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapid.publicKey),
        });
      }

      const json = sub.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error("Browser returned an incomplete push subscription.");
      }

      await registerPushSubscription(token, {
        matchId,
        endpoint: json.endpoint,
        keys: {
          p256dh: json.keys.p256dh,
          auth: json.keys.auth,
        },
      });

      setState("subscribed");
      setMessage("Subscribed to wicket alerts for this match.");
    } catch (err) {
      setMessage(
        err instanceof ApiClientError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Unable to enable wicket notifications.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleUnsubscribe() {
    if (!token || !supported || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => {});
        await removePushSubscription(token, endpoint);
      }
      setState("idle");
      setMessage("Unsubscribed from wicket alerts.");
    } catch (err) {
      setMessage(
        err instanceof ApiClientError
          ? err.message
          : "Unable to unsubscribe right now.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (state === "unsupported") {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/70 px-2.5 py-1.5 text-[11px] text-slate-400">
        <BellOff className="h-3.5 w-3.5" />
        Wicket push unsupported in this browser
      </div>
    );
  }

  if (!token) {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/70 px-2.5 py-1.5 text-[11px] text-slate-400">
        <Bell className="h-3.5 w-3.5" />
        Sign in to enable wicket alerts
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {state === "subscribed" ? (
        <button
          type="button"
          onClick={() => void handleUnsubscribe()}
          disabled={busy}
          aria-label="Disable wicket push notifications"
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BellRing className="h-3.5 w-3.5" />}
          Wicket Alerts On (Unsubscribe)
        </button>
      ) : state === "denied" ? (
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          <BellOff className="h-3.5 w-3.5" />
          Notifications blocked in browser
        </span>
      ) : (
        <button
          type="button"
          onClick={() => void handleSubscribe()}
          disabled={busy}
          aria-label="Enable wicket push notifications"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/50 hover:text-emerald-200 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bell className="h-3.5 w-3.5" />}
          Enable Wicket Alerts
        </button>
      )}

      {message && (
        <span role="status" aria-live="polite" className="text-[11px] text-slate-300">
          {message}
        </span>
      )}
    </div>
  );
}
