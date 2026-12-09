"use client";

import { useId, type CSSProperties } from "react";

export function AIBrandMark({ className = "h-5 w-5" }: { className?: string }) {
  const uid = useId();
  const bladeId = `helios-blade-${uid}`;
  const sheenId = `helios-sheen-${uid}`;
  const sunId = `helios-sun-${uid}`;
  const glowId = `helios-glow-${uid}`;

  return (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Helios AI"
    >
      <style>{`
        @keyframes heliosBladeBreathe {
          0%, 100% {
            transform: rotate(calc(var(--helios-angle) - 18deg)) translateY(-3px) scale(0.92);
            opacity: 0.85;
          }
          45%, 65% {
            transform: rotate(var(--helios-angle)) translateY(0px) scale(1);
            opacity: 1;
          }
        }
        @keyframes heliosSolarPulse {
          0%, 100% {
            transform: scale(0.9) rotate(-12deg);
            opacity: 0.92;
          }
          45%, 65% {
            transform: scale(1.04) rotate(0deg);
            opacity: 1;
          }
        }
        @keyframes heliosHaloBreathe {
          0%, 100% {
            transform: scale(0.82);
            opacity: 0.45;
          }
          50% {
            transform: scale(1.06);
            opacity: 0.85;
          }
        }
        .helios-blade {
          animation: heliosBladeBreathe 3.6s cubic-bezier(0.22, 1, 0.36, 1) infinite;
          transform-origin: 50px 50px;
        }
        .helios-core {
          animation: heliosSolarPulse 3.6s cubic-bezier(0.22, 1, 0.36, 1) infinite;
          transform-origin: 50px 50px;
        }
        .helios-halo {
          animation: heliosHaloBreathe 3.6s cubic-bezier(0.22, 1, 0.36, 1) infinite;
          transform-origin: 50px 50px;
        }
      `}</style>

      <defs>
        <radialGradient id={glowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.5" />
          <stop offset="55%" stopColor="#EC4899" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#4F46E5" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={sunId} x1="36" y1="64" x2="64" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#EA580C" />
          <stop offset="55%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#FCD34D" />
        </linearGradient>
        <linearGradient id={bladeId} x1="30" y1="12" x2="72" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#A5B4FC" stopOpacity="0.96" />
          <stop offset="50%" stopColor="#60A5FA" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#4F46E5" stopOpacity="0.98" />
        </linearGradient>
        <linearGradient id={sheenId} x1="34" y1="14" x2="58" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>

      <circle className="helios-halo" cx="50" cy="50" r="35" fill={`url(#${glowId})`} />

      {[0, 90, 180, 270].map((deg) => (
        <g
          key={deg}
          className="helios-blade"
          style={{ "--helios-angle": `${deg}deg` } as CSSProperties}
        >
          <path
            d="M50 11C64.8 11 77.6 19.3 84.1 31.5C75.2 26.2 63.4 25.4 52.8 30.2C44.5 34 38.4 39.8 34.4 47.2C32.2 35.4 35.6 21.8 44.5 13.8C46.2 12.2 48.1 11 50 11Z"
            fill={`url(#${bladeId})`}
            stroke="#4338CA"
            strokeOpacity="0.22"
            strokeWidth="1.1"
          />
          <path
            d="M50 11C60.5 11 70 15.2 76.8 22.1C67.5 19.6 56.8 20.6 47.4 25.8C41.8 28.9 37.3 33.4 34.4 40.5C33.4 30.2 37.2 19.6 44.5 13.8C46.2 12.2 48.1 11 50 11Z"
            fill={`url(#${sheenId})`}
          />
        </g>
      ))}

      <g className="helios-core">
        <circle cx="50" cy="50" r="12" fill={`url(#${sunId})`} />
        <path
          d="M50 42.2L52.1 47.9L57.8 50L52.1 52.1L50 57.8L47.9 52.1L42.2 50L47.9 47.9L50 42.2Z"
          fill="white"
          fillOpacity="0.95"
        />
      </g>
    </svg>
  );
}
