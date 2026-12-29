import React from 'react';
import { APK_FILE_NAME, APP_VERSION } from '../version';

interface MobileApkModalProps {
  onClose: () => void;
}

export const MobileApkModal: React.FC<MobileApkModalProps> = ({ onClose }) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4">
      <div className="relative flex w-full max-w-lg flex-col gap-5 border border-white/15 bg-[#0B0F15] p-6 shadow-2xl">
        {/* Linha de acento tático superior */}
        <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-amber-500 via-amber-300 to-transparent" />

        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <div className="font-mono-tabular text-[11px] font-bold tracking-[0.2em] text-amber-400 uppercase">
              VERSÃO MOBILE · ANDROID
            </div>
            <h2 className="mt-0.5 font-display text-2xl font-bold tracking-wide text-white uppercase">
              Baixar APK Android
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="border border-white/15 bg-[#141A23] px-3.5 py-1.5 font-display text-xs font-bold tracking-wider text-zinc-200 uppercase transition-colors hover:border-amber-500 hover:text-white"
          >
            Fechar
          </button>
        </div>

        {/* Cartão único de Download da Versão Mobile */}
        <div className="flex flex-col gap-4 border border-emerald-500/30 bg-[#0F151D] p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="font-mono-tabular text-[10px] font-bold tracking-widest text-emerald-400 uppercase">
                PACOTE INSTALÁVEL ASSINADO (v1 + v2 + v3)
              </div>
              <div className="mt-0.5 font-display text-lg font-bold text-white">
                {APK_FILE_NAME}
              </div>
            </div>
            <span className="border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-mono-tabular text-[11px] font-bold text-emerald-300">
              v{APP_VERSION}
            </span>
          </div>

          <p className="text-xs leading-relaxed text-zinc-300">
            Versão completa para celular Android em tela cheia (paisagem), com controles touch
            personalizáveis, mira ao segurar/soltar e gráficos otimizados. Com internet, o app
            conecta sozinho ao servidor online e joga junto com quem está no navegador (PC ou
            celular) e no app de PC: cross-play automático. Crie uma sala ou entre em uma sala
            existente.
          </p>

          <a
            href="/api/download-apk"
            download={APK_FILE_NAME}
            className="flex items-center justify-center gap-2.5 bg-amber-500 py-3.5 font-display text-sm font-extrabold tracking-widest text-black uppercase shadow-lg transition-colors hover:bg-amber-400"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4 stroke-current stroke-[2.5]" fill="none">
              <path d="M12 3v12m0 0l-4-4m4 4l4-4M4 19h16" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>BAIXAR ZONA ZERO APK (ANDROID)</span>
          </a>

          <ol className="space-y-1.5 border-t border-white/10 pt-3 text-[11px] text-zinc-400">
            <li>
              <strong className="text-zinc-200">1.</strong> Baixe o arquivo{' '}
              <span className="font-mono-tabular text-amber-300">{APK_FILE_NAME}</span> e
              envie para o seu celular Android.
            </li>
            <li>
              <strong className="text-zinc-200">2.</strong> Toque no arquivo no celular e permita{' '}
              <strong className="text-zinc-200">Instalar apps desconhecidos</strong> se solicitado.
            </li>
            <li>
              <strong className="text-zinc-200">3.</strong> Abra o aplicativo com internet: ele
              conecta sozinho ao servidor online. Crie uma sala ou entre em uma sala existente
              para jogar com quem está no navegador e no PC. A HUD touch pode ser ajustada em{' '}
              <strong className="text-zinc-200">Configurações → Mobile &amp; HUD</strong>.
            </li>
          </ol>
        </div>
      </div>
    </div>
  );
};
