// Capacitor-ready device adapter.
// On Web/PWA, uses standard browser APIs and universal URL schemes.
// When packaged with Capacitor (Milestone 6), swap native hooks behind this boundary
// without changing any UI component.

export function isNativeCapacitor(): boolean {
  return typeof window !== 'undefined' && 'Capacitor' in window;
}

export function openMapsNavigation(address: string, lat?: number | null, lng?: number | null): void {
  const query = lat != null && lng != null ? `${lat},${lng}` : encodeURIComponent(address);
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const url = isIOS
    ? `https://maps.apple.com/?daddr=${query}`
    : `https://www.google.com/maps/dir/?api=1&destination=${query}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function openPhoneCall(phone: string): void {
  const cleaned = phone.replace(/[^\d+]/g, '');
  window.location.href = `tel:${cleaned}`;
}

export function openSMS(phone: string, body?: string): void {
  const cleaned = phone.replace(/[^\d+]/g, '');
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const sep = isIOS ? '&' : '?';
  const query = body ? `${sep}body=${encodeURIComponent(body)}` : '';
  window.location.href = `sms:${cleaned}${query}`;
}

export async function shareTextSummary(title: string, text: string): Promise<'shared' | 'copied'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    await navigator.share({ title, text });
    return 'shared';
  }
  await navigator.clipboard.writeText(text);
  return 'copied';
}
