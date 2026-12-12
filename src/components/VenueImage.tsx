import React, { useState } from 'react';
import type { SportType } from '../../shared/contracts';

interface VenueImageProps {
  src: string;
  alt: string;
  sport?: SportType;
  className?: string;
}

const FALLBACK_GRADIENTS: Record<string, string> = {
  Cricket: 'from-emerald-700 via-emerald-600 to-teal-700',
  Football: 'from-green-700 via-emerald-600 to-lime-700',
  Badminton: 'from-sky-700 via-teal-600 to-emerald-600',
  Basketball: 'from-amber-700 via-orange-600 to-rose-700',
  Volleyball: 'from-indigo-700 via-blue-600 to-sky-700',
};

export const VenueImage: React.FC<VenueImageProps> = ({
  src,
  alt,
  sport = 'Cricket',
  className = '',
}) => {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    const gradient = FALLBACK_GRADIENTS[sport] || FALLBACK_GRADIENTS.Cricket;
    return (
      <div
        role="img"
        aria-label={alt}
        className={`relative aspect-[16/9] w-full overflow-hidden bg-gradient-to-br ${gradient} flex flex-col items-center justify-center text-white p-4 ${className}`}
      >
        <svg
          className="w-12 h-12 opacity-85 mb-2"
          viewBox="0 0 64 64"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="6"
            y="14"
            width="52"
            height="36"
            rx="4"
            stroke="currentColor"
            strokeWidth="2.5"
          />
          <line x1="32" y1="14" x2="32" y2="50" stroke="currentColor" strokeWidth="2.5" />
          <circle cx="32" cy="32" r="8" stroke="currentColor" strokeWidth="2.5" />
        </svg>
        <span className="font-display font-semibold text-sm text-center line-clamp-1">
          {alt}
        </span>
      </div>
    );
  }

  return (
    <div className={`relative aspect-[16/9] w-full overflow-hidden bg-[#E5E7EB] ${className}`}>
      <img
        src={src}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
      />
    </div>
  );
};
