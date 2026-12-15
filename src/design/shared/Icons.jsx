import React from 'react';

export function BrandLogoIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2L3 7v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V7l-9-5z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}

export function SearchIcon() {
  return (
    <svg className="search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

export function OfficialSealSvg({ size = 72, locale = 'en' }) {
  const label = locale === 'es' ? 'Marca de certificado de CourtOrdered.me' : 'CourtOrdered.me certificate mark';
  return (
    <svg width={size} height={size} viewBox="0 0 80 80" fill="none" role="img" aria-label={label}>
      <circle cx="40" cy="40" r="36" fill="#EBF5F5" stroke="#0D7377" strokeWidth="2.5" />
      <circle cx="40" cy="40" r="29" stroke="#12263A" strokeWidth="1.2" strokeDasharray="3 3" />
      <path d="M40 20L27 26v10c0 9.1 5.5 17.5 13 20 7.5-2.5 13-10.9 13-20V26L40 20z" fill="#12263A" />
      <path d="M34.5 39.5l3.5 3.5 7.5-7.5" stroke="#2DD4BF" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function BookIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
    </svg>
  );
}

export function HeadphonesIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
      <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
    </svg>
  );
}
