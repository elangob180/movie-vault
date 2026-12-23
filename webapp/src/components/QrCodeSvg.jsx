import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function QrCodeSvg({ value, size = 156 }) {
  const [dataUrl, setDataUrl] = useState('');

  useEffect(() => {
    if (!value) { setDataUrl(''); return; }
    let cancelled = false;
    QRCode.toDataURL(value, { width: size, margin: 1, color: { dark: '#0f172a', light: '#ffffff' } })
      .then(url => { if (!cancelled) setDataUrl(url); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [value, size]);

  if (!dataUrl) return null;
  return (
    <img
      src={dataUrl}
      alt={`QR code for ${value}`}
      width={size}
      height={size}
      style={{ borderRadius: 12, background: '#fff', padding: 6, border: '1px solid var(--border2)', display: 'block' }}
    />
  );
}
