import React from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  onOpenApkModal?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ onOpenApkModal }) => {
  const { isInstallable, isInstalled, install } = usePWAInstall();

  return (
    <div className="flex items-center gap-2">
      {!isInstalled && isInstallable && (
        <button
          type="button"
          onClick={install}
          className="flex items-center gap-1.5 rounded border border-emerald-500/60 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-300 transition hover:bg-emerald-500/25 whitespace-nowrap"
        >
          Instalar App Nativo
        </button>
      )}
      {onOpenApkModal && (
        <button
          type="button"
          onClick={onOpenApkModal}
          className="flex items-center gap-1.5 rounded border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-300 transition hover:bg-amber-500/25 whitespace-nowrap"
        >
          <svg className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z"
            />
          </svg>
          APK Celular & Programa PC
        </button>
      )}
    </div>
  );
};
