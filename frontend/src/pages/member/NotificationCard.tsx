import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { api } from '../../api/client';

const supported =
  import.meta.env.PROD &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

export function NotificationCard() {
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [blocked, setBlocked] = useState(supported && Notification.permission === 'denied');
  const [busy, setBusy] = useState(supported);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!supported) return;
    let active = true;
    const refreshPermission = () => setBlocked(Notification.permission === 'denied');
    window.addEventListener('focus', refreshPermission);
    async function load() {
      try {
        const config = await api<{ publicKey: string | null }>('/notifications');
        let worker = await navigator.serviceWorker.getRegistration();
        if (config.publicKey) {
          worker ??= await navigator.serviceWorker.register('/sw.js');
          if (!worker.active) worker = await navigator.serviceWorker.ready;
        }
        const existing = await worker?.pushManager.getSubscription();
        const status =
          existing &&
          (await api<{ enabled: boolean }>('/notifications/status', 'POST', {
            endpoint: existing.endpoint,
          }));
        if (active) {
          setPublicKey(config.publicKey);
          setRegistration(worker ?? null);
          setEnabled(!!status?.enabled);
        }
      } catch {
        if (active) setError('Could not check notifications on this device.');
      } finally {
        if (active) setBusy(false);
      }
    }
    void load();
    return () => {
      active = false;
      window.removeEventListener('focus', refreshPermission);
    };
  }, []);

  async function toggle() {
    if ((!registration || !publicKey) && !enabled) return;
    setBusy(true);
    setError('');
    try {
      const manager = registration!.pushManager;
      if (enabled) {
        const existing = await manager.getSubscription();
        if (existing) {
          await api('/notifications/subscription', 'DELETE', { endpoint: existing.endpoint });
          setEnabled(false);
          await existing.unsubscribe();
        } else {
          setEnabled(false);
        }
        return;
      }
      const permission = await Notification.requestPermission();
      setBlocked(permission === 'denied');
      if (permission !== 'granted') return;
      const existing = await manager.getSubscription();
      const subscription =
        existing ??
        (await manager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: publicKey!,
        }));
      try {
        await api('/notifications/subscription', 'PUT', subscription.toJSON());
        setEnabled(true);
      } catch (e) {
        if (!existing) await subscription.unsubscribe().catch(() => {});
        throw e;
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const status = blocked
    ? 'Notifications are blocked in your browser settings.'
    : busy && !registration
      ? 'Checking notifications…'
      : !registration || !publicKey
        ? 'Notifications are unavailable on this device.'
        : enabled
          ? 'Notifications are enabled on this device.'
          : 'Notifications are off on this device.';

  return (
    <section className="panel">
      <h3>Gathering notifications</h3>
      <p>Get RSVP reminders and cancellation alerts on this device.</p>
      <p role="status">{status}</p>
      {error && (
        <p role="alert" className="red-text">
          {error}
        </p>
      )}
      {(enabled || (registration && publicKey && !blocked)) && (
        <button type="button" className="button ghost" onClick={toggle} disabled={busy}>
          <Bell size={17} /> {enabled ? 'Disable notifications' : 'Enable notifications'}
        </button>
      )}
    </section>
  );
}
