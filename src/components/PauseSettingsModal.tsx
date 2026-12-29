import React, { useEffect, useRef, useState } from 'react';
import {
  applyGraphicsPreset,
  exportPlayerProfile,
  importPlayerProfile,
} from '../game/systems/ProgressionSystem';
import { OPTICS_CONFIG } from '../game/constants';
import { APP_VERSION } from '../version';
import {
  DEFAULT_GAMEPAD_BINDINGS,
  GAMEPAD_ACTION_LABELS,
  GAMEPAD_ACTIONS,
  GamepadAction,
  shortGamepadButtonName,
} from '../game/systems/GamepadSystem';
import {
  GameSettings,
  GraphicsQuality,
  OpticKind,
  ParticleQuality,
  ShadowQuality,
  TimeOfDay,
  ViewDistanceQuality,
} from '../game/types';

interface PauseSettingsModalProps {
  settings: GameSettings;
  inMatch: boolean;
  onUpdateSettings: (next: GameSettings) => void;
  onProfileImported?: () => void;
  onOpenHudEditor?: () => void;
  onClose: () => void;
  onLeaveMatch?: () => void;
}

type SettingsTab = 'graphics' | 'mobile' | 'mouse' | 'sens' | 'gamepad' | 'audio' | 'backup';

/** Miras com barra de sensibilidade própria. */
const OPTIC_KINDS: OpticKind[] = ['iron', 'reddot', '2x', '3x', '4x', '6x', '8x'];

export const PauseSettingsModal: React.FC<PauseSettingsModalProps> = ({
  settings,
  inMatch,
  onUpdateSettings,
  onProfileImported,
  onOpenHudEditor,
  onClose,
  onLeaveMatch,
}) => {
  const [tab, setTab] = useState<SettingsTab>('graphics');
  const [backupText, setBackupText] = useState('');
  const [backupMsg, setBackupMsg] = useState('');
  const backupFileRef = useRef<HTMLInputElement | null>(null);

  const update = <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => {
    onUpdateSettings({ ...settings, [key]: value });
  };

  // ===== Controle (joystick) =====
  // Espelho do estado atual para o loop de captura de botão não ficar preso em
  // uma renderização antiga das configurações.
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [padInfo, setPadInfo] = useState<{ connected: boolean; id: string }>({
    connected: false,
    id: '',
  });
  const [capturingAction, setCapturingAction] = useState<GamepadAction | null>(null);

  // Mostra em tempo real qual controle está conectado (Xbox, PlayStation...)
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const pads =
        typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function'
          ? navigator.getGamepads()
          : null;
      let pad: Gamepad | null = null;
      if (pads) {
        for (let i = 0; i < pads.length; i++) {
          const p = pads[i];
          if (p && p.connected) {
            pad = p;
            break;
          }
        }
      }
      const connected = Boolean(pad);
      const id = pad?.id ?? '';
      setPadInfo((prev) => (prev.connected === connected && prev.id === id ? prev : { connected, id }));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Captura: aperte um botão do controle para vincular à ação escolhida
  useEffect(() => {
    if (!capturingAction) return;
    let raf = 0;
    const startedAt = performance.now();
    const wasDown: Record<number, boolean> = {};
    const scan = () => {
      const pads =
        typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function'
          ? navigator.getGamepads()
          : null;
      let pad: Gamepad | null = null;
      if (pads) {
        for (let i = 0; i < pads.length; i++) {
          const p = pads[i];
          if (p && p.connected) {
            pad = p;
            break;
          }
        }
      }
      if (pad && performance.now() - startedAt > 120) {
        for (let i = 0; i < pad.buttons.length; i++) {
          const b = pad.buttons[i];
          const down = Boolean(b && (b.pressed || b.value > 0.5));
          if (wasDown[i] === undefined) {
            wasDown[i] = down;
            continue;
          }
          if (down && !wasDown[i]) {
            const current = settingsRef.current.gamepadBindings || {};
            onUpdateSettings({
              ...settingsRef.current,
              gamepadBindings: { ...current, [capturingAction]: i },
            });
            setCapturingAction(null);
            return;
          }
          wasDown[i] = down;
        }
      }
      raf = requestAnimationFrame(scan);
    };
    raf = requestAnimationFrame(scan);
    return () => cancelAnimationFrame(raf);
  }, [capturingAction, onUpdateSettings]);

  const renderScale = settings.renderScale ?? 1.0;
  const shadowQuality: ShadowQuality =
    settings.shadowQuality ??
    (settings.graphicsQuality === 'potato' || settings.graphicsQuality === 'low'
      ? 'off'
      : settings.graphicsQuality === 'medium'
        ? 'low'
        : settings.graphicsQuality === 'high'
          ? 'medium'
          : 'high');
  const viewDistance: ViewDistanceQuality =
    settings.viewDistance ??
    (settings.graphicsQuality === 'potato'
      ? 'near'
      : settings.graphicsQuality === 'low' || settings.graphicsQuality === 'medium'
        ? 'medium'
        : settings.graphicsQuality === 'high'
          ? 'far'
          : 'ultra');
  const particleQuality: ParticleQuality =
    settings.particleQuality ??
    (settings.graphicsQuality === 'potato' || settings.graphicsQuality === 'low'
      ? 'low'
      : settings.graphicsQuality === 'medium'
        ? 'medium'
        : 'high');

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/84 p-3 sm:p-6">
      <div className="relative flex max-h-[93dvh] w-full max-w-4xl flex-col overflow-hidden border border-white/15 bg-[#0B0F15] shadow-2xl">
        {/* Linha de acento tático Warzone */}
        <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-amber-500 via-amber-300 to-transparent" />

        {/* Cabeçalho */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#0E131B] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="h-5 w-1 bg-amber-500" />
            <div>
              <div className="font-mono-tabular text-[10px] font-bold tracking-[0.2em] text-amber-400 uppercase">
                SISTEMA TÁTICO · ZONA ZERO v{APP_VERSION}
              </div>
              <h2 className="font-display text-lg font-bold tracking-wider text-white uppercase sm:text-xl">
                {inMatch ? 'PAUSA & CONFIGURAÇÕES' : 'CONFIGURAÇÕES COMPLETAS'}
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenHudEditor && (
              <button
                type="button"
                onClick={onOpenHudEditor}
                className="border border-sky-400/55 bg-sky-500/15 px-3 py-1.5 font-display text-xs font-bold tracking-wider text-sky-200 uppercase transition-colors hover:bg-sky-500/25"
              >
                Personalizar HUD Mobile
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="border border-white/15 bg-[#151B24] px-3.5 py-1.5 font-display text-xs font-bold tracking-wider text-white uppercase transition-colors hover:border-amber-500"
            >
              {inMatch ? 'Continuar' : 'Fechar'}
            </button>
          </div>
        </div>

        {/* Abas Estilo Warzone */}
        <div className="grid grid-cols-3 border-b border-white/10 bg-[#0D1118] text-xs sm:grid-cols-7">
          {(
            [
              ['graphics', 'Gráficos & FPS'],
              ['mobile', 'Mobile & HUD'],
              ['mouse', 'Mouse & Mira'],
              ['sens', 'Sensibilidade'],
              ['gamepad', 'Controle'],
              ['audio', 'Áudio'],
              ['backup', 'Salvar Configs'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`border-b-2 py-2.5 font-display text-xs font-bold tracking-wider uppercase transition-colors sm:py-3 ${
                tab === key
                  ? 'border-amber-500 bg-amber-500/10 text-amber-400'
                  : 'border-transparent text-zinc-400 hover:bg-white/5 hover:text-zinc-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Conteúdo com Scroll */}
        <div className="flex-1 space-y-5 overflow-y-auto p-4 text-xs sm:p-5">
          {tab === 'graphics' && (
            <>
              {/* 5 Presets Gráficos (do Extremo FPS até Ultra Fluido) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-display text-xs font-bold tracking-wider text-amber-400 uppercase">
                    Preset Gráfico Rápido
                  </span>
                  <span className="text-[11px] text-zinc-400">
                    Escolha leveza máxima ou visual cinematográfico
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                  {(
                    [
                      ['potato', 'Extremo FPS', 'Celular Fraco'],
                      ['low', 'Baixo', 'Leve'],
                      ['medium', 'Médio', 'Equilibrado'],
                      ['high', 'Alto', 'Nítido'],
                      ['ultra', 'Ultra', 'Máximo'],
                    ] as [GraphicsQuality, string, string][]
                  ).map(([q, label, sub]) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ ...applyGraphicsPreset(settings, q), qualityUserSet: true })
                      }
                      className={`flex flex-col items-center border px-2 py-2 transition-colors ${
                        settings.graphicsQuality === q
                          ? 'border-amber-400 bg-amber-500 text-black'
                          : 'border-white/10 bg-[#121720] text-zinc-300 hover:border-white/30 hover:text-white'
                      }`}
                    >
                      <span className="font-display text-xs font-extrabold tracking-wide uppercase">
                        {label}
                      </span>
                      <span
                        className={`text-[10px] ${
                          settings.graphicsQuality === q ? 'text-black/75' : 'text-zinc-500'
                        }`}
                      >
                        {sub}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Ajustes Granulares de Desempenho & Qualidade */}
              <div className="grid grid-cols-1 gap-4 border-t border-white/10 pt-4 sm:grid-cols-2">
                {/* Escala de Resolução */}
                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <div className="flex justify-between">
                    <span className="font-semibold text-zinc-200">Escala de Resolução 3D</span>
                    <span className="font-mono-tabular font-bold text-amber-400">
                      {Math.round(renderScale * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.50"
                    max="1.25"
                    step="0.05"
                    value={renderScale}
                    onChange={(e) => update('renderScale', parseFloat(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                  <p className="text-[10px] text-zinc-500">
                    Reduza para 60–75% para dobrar o FPS em celulares fracos; 100–115% para máxima nitidez no PC.
                  </p>
                </div>

                {/* FOV */}
                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <div className="flex justify-between">
                    <span className="font-semibold text-zinc-200">Campo de Visão (FOV)</span>
                    <span className="font-mono-tabular font-bold text-amber-400">{settings.fov}°</span>
                  </div>
                  <input
                    type="range"
                    min="65"
                    max="105"
                    step="1"
                    value={settings.fov}
                    onChange={(e) => update('fov', parseInt(e.target.value, 10))}
                    className="w-full accent-amber-500"
                  />
                  <p className="text-[10px] text-zinc-500">
                    FOV 80°–95° amplia visão lateral estilo Warzone.
                  </p>
                </div>

                {/* Qualidade de Sombras */}
                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <span className="font-semibold text-zinc-200">Qualidade de Sombras</span>
                  <div className="grid grid-cols-4 gap-1 bg-zinc-950 p-1">
                    {(
                      [
                        ['off', 'Deslig.'],
                        ['low', 'Baixo'],
                        ['medium', 'Médio'],
                        ['high', 'Alto'],
                      ] as [ShadowQuality, string][]
                    ).map(([sq, label]) => (
                      <button
                        key={sq}
                        type="button"
                        onClick={() => update('shadowQuality', sq)}
                        className={`py-1.5 font-display text-[11px] font-bold uppercase ${
                          shadowQuality === sq
                            ? 'bg-amber-500 text-black'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Distância de Visão */}
                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <span className="font-semibold text-zinc-200">Distância de Renderização</span>
                  <div className="grid grid-cols-4 gap-1 bg-zinc-950 p-1">
                    {(
                      [
                        ['near', 'Perto'],
                        ['medium', 'Média'],
                        ['far', 'Longe'],
                        ['ultra', 'Ultra'],
                      ] as [ViewDistanceQuality, string][]
                    ).map(([vd, label]) => (
                      <button
                        key={vd}
                        type="button"
                        onClick={() => update('viewDistance', vd)}
                        className={`py-1.5 font-display text-[11px] font-bold uppercase ${
                          viewDistance === vd
                            ? 'bg-amber-500 text-black'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Qualidade de Partículas */}
                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <span className="font-semibold text-zinc-200">Partículas & Explosões</span>
                  <div className="grid grid-cols-3 gap-1 bg-zinc-950 p-1">
                    {(
                      [
                        ['low', 'Leve'],
                        ['medium', 'Médio'],
                        ['high', 'Alto'],
                      ] as [ParticleQuality, string][]
                    ).map(([pq, label]) => (
                      <button
                        key={pq}
                        type="button"
                        onClick={() => update('particleQuality', pq)}
                        className={`py-1.5 font-display text-[11px] font-bold uppercase ${
                          particleQuality === pq
                            ? 'bg-amber-500 text-black'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Limite de FPS */}
                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <span className="font-semibold text-zinc-200">Limite de FPS (Bateria / Estabilidade)</span>
                  <div className="grid grid-cols-4 gap-1 bg-zinc-950 p-1">
                    {(
                      [
                        [0, 'Livre'],
                        [30, '30 FPS'],
                        [60, '60 FPS'],
                        [120, '120 FPS'],
                      ] as const
                    ).map(([cap, label]) => (
                      <button
                        key={cap}
                        type="button"
                        onClick={() => update('fpsLimit', cap)}
                        className={`py-1.5 font-mono-tabular text-[11px] font-bold ${
                          (settings.fpsLimit ?? 0) === cap
                            ? 'bg-amber-500 text-black'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Skybox / Atmosfera */}
              <div className="space-y-1.5 border-t border-white/10 pt-3">
                <span className="font-display text-xs font-bold tracking-wider text-zinc-200 uppercase">
                  Clima & Iluminação do Mapa
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => update('dynamicWeather', true)}
                    className={`border py-1.5 text-[11px] font-semibold transition-colors ${
                      settings.dynamicWeather !== false
                        ? 'border-amber-400 bg-amber-500 text-black'
                        : 'border-white/10 bg-[#10151E] text-zinc-400 hover:text-white'
                    }`}
                  >
                    Ciclo Dinâmico (Dia/Noite)
                  </button>
                  <button
                    type="button"
                    onClick={() => update('dynamicWeather', false)}
                    className={`border py-1.5 text-[11px] font-semibold transition-colors ${
                      settings.dynamicWeather === false
                        ? 'border-amber-400 bg-amber-500 text-black'
                        : 'border-white/10 bg-[#10151E] text-zinc-400 hover:text-white'
                    }`}
                  >
                    Clima Travado
                  </button>
                </div>
                <p className="text-[10px] text-zinc-500">
                  {settings.dynamicWeather === false
                    ? 'O clima escolhido abaixo fica fixo: céu, sol e névoa não mudam durante a partida.'
                    : 'A iluminação muda com o tempo. O clima abaixo define a hora de início.'}
                </p>
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
                  {(
                    [
                      ['morning', 'Manhã'],
                      ['afternoon', 'Tarde'],
                      ['sunset', 'Pôr do Sol'],
                      ['night', 'Noite'],
                      ['storm', 'Tempestade'],
                      ['aurora', 'Aurora'],
                      ['desert_haze', 'Rubro'],
                      ['cyber_dusk', 'Violeta'],
                    ] as [TimeOfDay, string][]
                  ).map(([tod, label]) => (
                    <button
                      key={tod}
                      type="button"
                      onClick={() =>
                        // Escolher um clima trava o ciclo e aplica o preset na hora
                        onUpdateSettings({ ...settings, dynamicWeather: false, timeOfDay: tod })
                      }
                      className={`border py-1.5 text-[11px] font-semibold transition-colors ${
                        settings.timeOfDay === tod
                          ? 'border-amber-400 bg-amber-500 text-black'
                          : 'border-white/10 bg-[#10151E] text-zinc-400 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Toggles Individuais de Pós-FX e Otimização */}
              <div className="grid grid-cols-2 gap-2.5 border-t border-white/10 pt-3 sm:grid-cols-3">
                {(
                  [
                    ['adaptivePerformance', 'Otimização Adaptativa (Auto FPS)'],
                    ['colorGradingEnabled', 'Contraste Cinematográfico'],
                    ['ssaoEnabled', 'Nitidez & Micro-Sombras'],
                    ['bloomEnabled', 'Bloom (Brilho de Luzes)'],
                    ['aaEnabled', 'Anti-Aliasing Extra (SMAA)'],
                    ['dofEnabled', 'Desfoque Periférico ao Mirar'],
                    ['motionBlurEnabled', 'Motion Blur Sutil'],
                    ['waterEffectsEnabled', 'Ondas & Reflexos na Água'],
                    ['windEnabled', 'Vento na Vegetação'],
                    ['showFps', 'Contador de FPS na Tela'],
                    ['friendlyFire', 'Friendly Fire (dano em aliados)'],
                    ['debugPanel', 'Painel Telemetria [F3]'],
                  ] as [keyof GameSettings, string][]
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center gap-2 border border-white/10 bg-[#10151E] px-2.5 py-2 text-zinc-200 hover:border-white/25"
                  >
                    <input
                      type="checkbox"
                      checked={
                        key === 'adaptivePerformance'
                          ? settings.adaptivePerformance !== false
                          : Boolean(settings[key])
                      }
                      onChange={(e) => update(key, e.target.checked as GameSettings[typeof key])}
                      className="h-3.5 w-3.5 accent-amber-500"
                    />
                    <span className="leading-tight">{label}</span>
                  </label>
                ))}
              </div>
            </>
          )}

          {tab === 'mobile' && (
            <>
              {/* Destaque: Editor de HUD Mobile */}
              {onOpenHudEditor && (
                <div className="flex flex-wrap items-center justify-between gap-3 border border-amber-500/40 bg-amber-500/10 p-4">
                  <div>
                    <div className="font-display text-sm font-bold tracking-wide text-white uppercase">
                      Editor de Layout e Tamanho Livre dos Botões
                    </div>
                    <p className="mt-0.5 text-[11px] text-zinc-300">
                      Arraste qualquer comando para onde quiser e ajuste o tamanho livremente de{' '}
                      <strong className="text-amber-300">25% até 350%</strong>, opacidade e presets
                      de 2, 3 ou 4 dedos.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenHudEditor}
                    className="bg-amber-500 px-4 py-2.5 font-display text-xs font-extrabold tracking-widest text-black uppercase hover:bg-amber-400"
                  >
                    ABRIR EDITOR DE HUD
                  </button>
                </div>
              )}

              {/* Modos principais Mobile */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {/* Modo de Controles Touch */}
                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <span className="font-semibold text-amber-400">Exibição dos Botões Touch</span>
                  <div className="grid grid-cols-3 gap-1 bg-zinc-950 p-1">
                    {(
                      [
                        ['auto', 'Automático'],
                        ['on', 'Sempre Ativo'],
                        ['off', 'Desligado'],
                      ] as const
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => update('touchControlsMode', m)}
                        className={`py-1.5 font-display text-[11px] font-bold uppercase ${
                          (settings.touchControlsMode ?? 'auto') === m
                            ? 'bg-amber-500 text-black'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Modo de Mira Mobile (Segurar vs Alternar) */}
                <div className="space-y-1.5 border border-amber-500/35 bg-[#10151E] p-3">
                  <span className="font-semibold text-amber-400">
                    Comportamento do Botão de Mira (ADS)
                  </span>
                  <div className="grid grid-cols-2 gap-1 bg-zinc-950 p-1">
                    <button
                      type="button"
                      onClick={() => update('mobileAdsMode', 'hold')}
                      className={`py-1.5 font-display text-[11px] font-bold uppercase ${
                        (settings.mobileAdsMode ?? 'toggle') === 'hold'
                          ? 'bg-amber-500 text-black'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Segurar p/ Mirar
                    </button>
                    <button
                      type="button"
                      onClick={() => update('mobileAdsMode', 'toggle')}
                      className={`py-1.5 font-display text-[11px] font-bold uppercase ${
                        (settings.mobileAdsMode ?? 'toggle') === 'toggle'
                          ? 'bg-amber-500 text-black'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Toque (Alternar)
                    </button>
                  </div>
                  <p className="text-[10px] text-zinc-400">
                    {(settings.mobileAdsMode ?? 'toggle') === 'hold'
                      ? 'Abre a mira enquanto segura o botão e fecha automaticamente ao soltar (permite arrastar o dedo para mirar).'
                      : 'Toca uma vez para abrir a mira e toca novamente para fechar.'}
                  </p>
                </div>

                {/* Tipo de Analógico (Flutuante vs Fixo) */}
                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <span className="font-semibold text-zinc-200">Tipo de Analógico 360°</span>
                  <div className="grid grid-cols-2 gap-1 bg-zinc-950 p-1">
                    <button
                      type="button"
                      onClick={() => update('mobileJoystickMode', 'floating')}
                      className={`py-1.5 font-display text-[11px] font-bold uppercase ${
                        (settings.mobileJoystickMode ?? 'floating') === 'floating'
                          ? 'bg-amber-500 text-black'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Flutuante (Onde Tocar)
                    </button>
                    <button
                      type="button"
                      onClick={() => update('mobileJoystickMode', 'fixed')}
                      className={`py-1.5 font-display text-[11px] font-bold uppercase ${
                        (settings.mobileJoystickMode ?? 'floating') === 'fixed'
                          ? 'bg-amber-500 text-black'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Fixo na Posição
                    </button>
                  </div>
                </div>

                {/* Toggles táticos Mobile */}
                <div className="grid grid-cols-1 gap-2 border border-white/10 bg-[#10151E] p-3">
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-zinc-200">
                    <span>Abrir Mira Automaticamente ao Atirar (Botão Dir.)</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.mobileQuickScopeFire)}
                      onChange={(e) => update('mobileQuickScopeFire', e.target.checked)}
                      className="h-4 w-4 accent-amber-500"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-zinc-200">
                    <span>Assistência de Mira Magnética (Aim Assist)</span>
                    <input
                      type="checkbox"
                      checked={settings.mobileAimAssist !== false}
                      onChange={(e) => update('mobileAimAssist', e.target.checked)}
                      className="h-4 w-4 accent-amber-500"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-zinc-200">
                    <div className="min-w-0">
                      <span>Corrida Automática Travada (continuar correndo ao soltar)</span>
                      <p className="text-[10px] text-zinc-400">
                        Desligado: analógico no fim do curso ainda corre; só não trava sozinho.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.mobileAutoSprint !== false}
                      onChange={(e) => update('mobileAutoSprint', e.target.checked)}
                      className="h-4 w-4 shrink-0 accent-amber-500"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-zinc-200">
                    <span>Vibração Tátil nos Botões (Haptic)</span>
                    <input
                      type="checkbox"
                      checked={settings.mobileVibration !== false}
                      onChange={(e) => update('mobileVibration', e.target.checked)}
                      className="h-4 w-4 accent-amber-500"
                    />
                  </label>
                </div>
              </div>

              {/* Sliders de Ajuste Fino de Câmera & Analógico Mobile */}
              <div className="grid grid-cols-1 gap-4 border-t border-white/10 pt-3 sm:grid-cols-2">
                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <div className="flex justify-between">
                    <span className="text-zinc-200">Sensibilidade Livre da Câmera Touch</span>
                    <span className="font-mono-tabular font-bold text-amber-400">
                      {(settings.touchSensitivity ?? 1.15).toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.20"
                    max="3.50"
                    step="0.05"
                    value={settings.touchSensitivity ?? 1.15}
                    onChange={(e) => update('touchSensitivity', parseFloat(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>

                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <div className="flex justify-between">
                    <span className="text-zinc-200">Sensibilidade ao Mirar (ADS Mobile)</span>
                    <span className="font-mono-tabular font-bold text-amber-400">
                      {(settings.mobileAdsSensitivity ?? 0.78).toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.20"
                    max="2.00"
                    step="0.02"
                    value={settings.mobileAdsSensitivity ?? 0.78}
                    onChange={(e) => update('mobileAdsSensitivity', parseFloat(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>

                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <div className="flex justify-between">
                    <span className="text-zinc-200">Aceleração de Giro Rápido Touch</span>
                    <span className="font-mono-tabular font-bold text-amber-400">
                      {Math.round((settings.mobileAimAcceleration ?? 0.35) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={settings.mobileAimAcceleration ?? 0.35}
                    onChange={(e) => update('mobileAimAcceleration', parseFloat(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>

                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <div className="flex justify-between">
                    <span className="text-zinc-200">Zona Morta do Analógico</span>
                    <span className="font-mono-tabular font-bold text-amber-400">
                      {Math.round((settings.mobileJoystickDeadzone ?? 0.12) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.02"
                    max="0.35"
                    step="0.01"
                    value={settings.mobileJoystickDeadzone ?? 0.12}
                    onChange={(e) => update('mobileJoystickDeadzone', parseFloat(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>

                {/* Giroscópio (Motion Aim) */}
                <div className="space-y-1.5 border border-cyan-500/35 bg-[#0B151E]/90 p-3">
                  <span className="font-semibold text-cyan-400">Mira por Giroscópio (Motion Aim)</span>
                  <div className="grid grid-cols-2 gap-1 bg-zinc-950 p-1">
                    <button
                      type="button"
                      onClick={() => update('mobileGyroEnabled', true)}
                      className={`py-1.5 font-display text-[11px] font-bold uppercase ${
                        settings.mobileGyroEnabled !== false
                          ? 'bg-cyan-500 text-black'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Ativado
                    </button>
                    <button
                      type="button"
                      onClick={() => update('mobileGyroEnabled', false)}
                      className={`py-1.5 font-display text-[11px] font-bold uppercase ${
                        settings.mobileGyroEnabled === false
                          ? 'bg-cyan-500 text-black'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Desativado
                    </button>
                  </div>
                  <p className="text-[10px] text-zinc-400">
                    Com a opção ligada o sensor fica ativo a partida inteira, sem botão no HUD. No iPhone aceite a permissão do sensor no primeiro toque.
                  </p>
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-zinc-200">
                    <span>Só em ADS (mira ao segurar botão Dir.)</span>
                    <input
                      type="checkbox"
                      checked={settings.mobileGyroScopeEnabled === true}
                      onChange={(e) => update('mobileGyroScopeEnabled', e.target.checked)}
                      className="h-4 w-4 accent-cyan-500"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-zinc-200">
                    <span>Inverter Eixo X (Horizontal)</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.mobileGyroInvertX)}
                      onChange={(e) => update('mobileGyroInvertX', e.target.checked)}
                      className="h-4 w-4 accent-cyan-500"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-zinc-200">
                    <span>Inverter Eixo Y (Vertical)</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.mobileGyroInvertY)}
                      onChange={(e) => update('mobileGyroInvertY', e.target.checked)}
                      className="h-4 w-4 accent-cyan-500"
                    />
                  </label>
                  <div className="space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-zinc-200">Sensibilidade do Giroscópio</span>
                      <span className="font-mono-tabular font-bold text-cyan-400">
                        {(settings.mobileGyroSensitivity ?? 1.0).toFixed(2)}x
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0.30"
                      max="3.00"
                      step="0.05"
                      value={settings.mobileGyroSensitivity ?? 1.0}
                      onChange={(e) => update('mobileGyroSensitivity', parseFloat(e.target.value))}
                      className="w-full accent-cyan-500"
                    />
                    <p className="text-[10px] text-zinc-400">
                      0.5x = lento/preciso | 1.0x = padrão | 2.0x+ = rápido para 180° quick-turn
                    </p>
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'gamepad' && (
            <div className="space-y-4">
              {/* Status da conexão do controle */}
              <div className="flex flex-wrap items-center justify-between gap-3 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      padInfo.connected ? 'bg-emerald-400' : 'bg-red-500'
                    }`}
                  />
                  <div>
                    <div className="font-display text-xs font-bold tracking-wider text-zinc-100 uppercase">
                      {padInfo.connected ? 'Controle Conectado' : 'Nenhum Controle Detectado'}
                    </div>
                    <div className="max-w-[300px] truncate text-[10px] text-zinc-400">
                      {padInfo.connected
                        ? padInfo.id
                        : 'Conecte por USB ou Bluetooth e aperte qualquer botão'}
                    </div>
                  </div>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-zinc-200">
                  <span className="text-[11px]">Suporte a Controle</span>
                  <input
                    type="checkbox"
                    checked={settings.gamepadEnabled !== false}
                    onChange={(e) => update('gamepadEnabled', e.target.checked)}
                    className="h-4 w-4 accent-amber-500"
                  />
                </label>
              </div>

              {/* Aim assist do controle */}
              <div className="space-y-2 border border-amber-500/35 bg-[#151208]/80 p-3">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-zinc-100">
                  <span className="font-semibold">Assistência de Mira no Controle (Aim Assist)</span>
                  <input
                    type="checkbox"
                    checked={settings.gamepadAimAssist !== false}
                    onChange={(e) => update('gamepadAimAssist', e.target.checked)}
                    className="h-4 w-4 accent-amber-500"
                  />
                </label>
                <p className="text-[10px] text-zinc-400">
                  Igual ao mobile: o giro fica mais lento quando a mira cruza um inimigo e o disparo
                  puxa levemente para o alvo. Vale para Xbox, PlayStation e controles genéricos.
                </p>
              </div>

              {/* Sensibilidade e zona morta */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <div className="flex justify-between">
                    <span className="text-zinc-200">Sensibilidade do Stick de Mira</span>
                    <span className="font-mono-tabular font-bold text-amber-400">
                      {(settings.gamepadSensitivity ?? 1.0).toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.20"
                    max="3.00"
                    step="0.05"
                    value={settings.gamepadSensitivity ?? 1.0}
                    onChange={(e) => update('gamepadSensitivity', parseFloat(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>

                <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3">
                  <div className="flex justify-between">
                    <span className="text-zinc-200">Zona Morta dos Analógicos</span>
                    <span className="font-mono-tabular font-bold text-amber-400">
                      {Math.round((settings.gamepadDeadzone ?? 0.16) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.02"
                    max="0.35"
                    step="0.01"
                    value={settings.gamepadDeadzone ?? 0.16}
                    onChange={(e) => update('gamepadDeadzone', parseFloat(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>
              </div>

              {/* Mapeamento de botões */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-display text-xs font-bold tracking-wider text-amber-400 uppercase">
                    Configurar Botões
                  </span>
                  <button
                    type="button"
                    onClick={() => update('gamepadBindings', {})}
                    className="border border-white/15 bg-[#151B24] px-2.5 py-1 font-display text-[10px] font-bold tracking-wider text-zinc-300 uppercase hover:border-amber-500 hover:text-white"
                  >
                    Restaurar Padrão
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {GAMEPAD_ACTIONS.map((action) => {
                    const btn = settings.gamepadBindings?.[action] ?? DEFAULT_GAMEPAD_BINDINGS[action];
                    const isCapturing = capturingAction === action;
                    return (
                      <div
                        key={action}
                        className="flex items-center justify-between gap-2 border border-white/10 bg-[#10151E] px-2.5 py-2"
                      >
                        <span className="text-zinc-200">{GAMEPAD_ACTION_LABELS[action]}</span>
                        <button
                          type="button"
                          onClick={() => setCapturingAction(isCapturing ? null : action)}
                          className={`min-w-[112px] border px-2 py-1 font-mono-tabular text-[10px] font-bold uppercase transition-colors ${
                            isCapturing
                              ? 'animate-pulse border-amber-400 bg-amber-500 text-black'
                              : 'border-white/15 bg-[#151B24] text-zinc-200 hover:border-amber-500'
                          }`}
                        >
                          {isCapturing ? 'Aperte...' : shortGamepadButtonName(btn)}
                        </button>
                      </div>
                    );
                  })}
                </div>
                <p className="text-[10px] text-zinc-400">
                  Clique ao lado da ação e aperte o botão desejado no controle. Stick esquerdo move,
                  stick direito mira. Xbox, PlayStation, Switch Pro e clones usam o mesmo mapeamento
                  padrão.
                </p>
              </div>
            </div>
          )}

          {tab === 'sens' && (
            <div className="space-y-4">
              {/* Barra Geral de Sensibilidade */}
              <div className="space-y-1.5 border border-amber-500/40 bg-[#151208]/80 p-3.5">
                <div className="flex justify-between">
                  <span className="font-semibold text-amber-300">
                    Sensibilidade Geral (todas as miras)
                  </span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {(settings.aimSensitivityMaster ?? 1.0).toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min="0.20"
                  max="3.00"
                  step="0.05"
                  value={settings.aimSensitivityMaster ?? 1.0}
                  onChange={(e) => update('aimSensitivityMaster', parseFloat(e.target.value))}
                  className="w-full accent-amber-500"
                />
                <p className="text-[10px] text-zinc-400">
                  Multiplica a mira do mouse, do toque e do giroscópio. O ajuste fino de cada mira fica
                  logo abaixo.
                </p>
              </div>

              {/* Sensibilidade por mira */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-xs font-bold tracking-wider text-amber-400 uppercase">
                    Sensibilidade por Mira
                  </span>
                  <button
                    type="button"
                    onClick={() => update('opticSensitivity', {})}
                    className="border border-white/15 bg-[#151B24] px-2.5 py-1 font-display text-[10px] font-bold tracking-wider text-zinc-200 uppercase hover:border-amber-500"
                  >
                    Restaurar Padrão
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {OPTIC_KINDS.map((kind) => {
                    const spec = OPTICS_CONFIG[kind];
                    const fallback = spec.fullScopeOverlay
                      ? settings.scopeSensitivity ?? 0.95
                      : settings.adsSensitivity ?? 1.0;
                    const value = settings.opticSensitivity?.[kind] ?? fallback;
                    return (
                      <div
                        key={kind}
                        className="space-y-1.5 border border-white/10 bg-[#10151E] p-3"
                      >
                        <div className="flex justify-between gap-2">
                          <span className="text-zinc-200">{spec.label}</span>
                          <span className="font-mono-tabular font-bold text-amber-400">
                            {value.toFixed(2)}x
                          </span>
                        </div>
                        <input
                          type="range"
                          min="0.20"
                          max="2.50"
                          step="0.05"
                          value={value}
                          onChange={(e) =>
                            update('opticSensitivity', {
                              ...(settings.opticSensitivity ?? {}),
                              [kind]: parseFloat(e.target.value),
                            })
                          }
                          className="w-full accent-amber-500"
                        />
                        <p className="text-[10px] text-zinc-500">
                          Zoom {spec.zoom.toFixed(1)}x — vale ao mirar com esta mira
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Giroscópio por mira */}
              <div className="space-y-2 border-t border-white/10 pt-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-xs font-bold tracking-wider text-cyan-400 uppercase">
                    Giroscópio por Mira
                  </span>
                  <button
                    type="button"
                    onClick={() => update('mobileGyroOpticSensitivity', {})}
                    className="border border-white/15 bg-[#151B24] px-2.5 py-1 font-display text-[10px] font-bold tracking-wider text-zinc-200 uppercase hover:border-cyan-500"
                  >
                    Restaurar Padrão
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {OPTIC_KINDS.map((kind) => {
                    const spec = OPTICS_CONFIG[kind];
                    const value = settings.mobileGyroOpticSensitivity?.[kind] ?? 1.0;
                    return (
                      <div key={kind} className="space-y-1.5 border border-cyan-500/25 bg-[#0B151E]/90 p-3">
                        <div className="flex justify-between gap-2">
                          <span className="text-zinc-200">{spec.label}</span>
                          <span className="font-mono-tabular font-bold text-cyan-400">
                            {value.toFixed(2)}x
                          </span>
                        </div>
                        <input
                          type="range"
                          min="0.20"
                          max="2.50"
                          step="0.05"
                          value={value}
                          onChange={(e) =>
                            update('mobileGyroOpticSensitivity', {
                              ...(settings.mobileGyroOpticSensitivity ?? {}),
                              [kind]: parseFloat(e.target.value),
                            })
                          }
                          className="w-full accent-cyan-500"
                        />
                      </div>
                    );
                  })}
                </div>
                <p className="text-[10px] text-zinc-400">
                  Vale ao mirar com aquela mira. A barra da aba Mobile &amp; HUD continua sendo a
                  sensibilidade geral do giroscópio.
                </p>
              </div>
            </div>
          )}

          {tab === 'mouse' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex justify-between">
                  <span className="text-zinc-200">Sensibilidade Geral do Mouse</span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {settings.sensitivity.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min="0.10"
                  max="4.00"
                  step="0.02"
                  value={settings.sensitivity}
                  onChange={(e) => update('sensitivity', parseFloat(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </div>

              <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex justify-between">
                  <span className="text-zinc-200">Sensibilidade ao Mirar (ADS 1x–2x)</span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {(settings.adsSensitivity ?? 1.0).toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min="0.20"
                  max="2.50"
                  step="0.05"
                  value={settings.adsSensitivity ?? 1.0}
                  onChange={(e) => update('adsSensitivity', parseFloat(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </div>

              <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex justify-between">
                  <span className="text-zinc-200">Sensibilidade de Luneta (3x–8x)</span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {(settings.scopeSensitivity ?? 0.95).toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min="0.20"
                  max="2.50"
                  step="0.05"
                  value={settings.scopeSensitivity ?? 0.95}
                  onChange={(e) => update('scopeSensitivity', parseFloat(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </div>

              <div className="flex items-center border border-white/10 bg-[#10151E] p-3.5 text-[11px] text-zinc-400">
                Visão em 1ª pessoa a pé e 3ª pessoa automática em veículos e helicópteros.
              </div>
            </div>
          )}

          {tab === 'backup' && (
            <div className="space-y-4">
              <div className="space-y-2 border border-amber-500/35 bg-[#151208]/80 p-3.5">
                <div className="font-display text-xs font-bold tracking-wider text-amber-400 uppercase">
                  Levar Configurações Para Outro Aparelho
                </div>
                <p className="text-[11px] text-zinc-300">
                  Salva todas as configurações, controles, sensibilidade, HUD mobile e posições dos botões.
                  Gere o código aqui, envie para o outro aparelho e cole no campo abaixo para aplicar.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const code = exportPlayerProfile();
                      setBackupText(code);
                      try {
                        navigator.clipboard?.writeText(code).catch(() => {});
                      } catch {
                        // clipboard indisponível
                      }
                      setBackupMsg('Código salvo e copiado. Envie para o outro aparelho.');
                    }}
                    className="bg-amber-500 px-3.5 py-2 font-display text-[11px] font-extrabold tracking-wider text-black uppercase hover:bg-amber-400"
                  >
                    Gerar e Copiar Código
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const code = exportPlayerProfile();
                      setBackupText(code);
                      try {
                        const blob = new Blob([code], { type: 'application/json' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `zonazero_configs_${new Date().toISOString().slice(0, 10)}.json`;
                        a.click();
                        setTimeout(() => URL.revokeObjectURL(url), 1500);
                        setBackupMsg('Arquivo de configurações baixado.');
                      } catch {
                        setBackupMsg('Não foi possível baixar o arquivo. Use o código.');
                      }
                    }}
                    className="border border-amber-500/45 bg-amber-500/10 px-3.5 py-2 font-display text-[11px] font-bold tracking-wider text-amber-300 uppercase hover:bg-amber-500/20"
                  >
                    Baixar Arquivo
                  </button>
                </div>
              </div>

              <div className="space-y-2 border border-white/10 bg-[#10151E] p-3.5">
                <div className="font-display text-xs font-bold tracking-wider text-zinc-200 uppercase">
                  Carregar Configurações
                </div>
                <textarea
                  value={backupText}
                  onChange={(e) => setBackupText(e.target.value)}
                  placeholder="Cole aqui o código de configurações do outro aparelho..."
                  className="h-28 w-full resize-y border border-white/15 bg-[#0B0F15] p-2 font-mono text-[10px] text-zinc-200 outline-none focus:border-amber-500"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const res = importPlayerProfile(backupText);
                      if (!res.ok || !res.settings) {
                        setBackupMsg(res.error || 'Não foi possível importar.');
                        return;
                      }
                      onUpdateSettings(res.settings);
                      onProfileImported?.();
                      setBackupMsg('Configurações e controles importados com sucesso.');
                    }}
                    className="bg-sky-500 px-3.5 py-2 font-display text-[11px] font-extrabold tracking-wider text-black uppercase hover:bg-sky-400"
                  >
                    Aplicar Código
                  </button>
                  <button
                    type="button"
                    onClick={() => backupFileRef.current?.click()}
                    className="border border-sky-400/45 bg-sky-500/10 px-3.5 py-2 font-display text-[11px] font-bold tracking-wider text-sky-200 uppercase hover:bg-sky-500/20"
                  >
                    Escolher Arquivo
                  </button>
                  <input
                    ref={backupFileRef}
                    type="file"
                    accept=".json,application/json,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      file.text()
                        .then((text) => {
                          setBackupText(text);
                          const res = importPlayerProfile(text);
                          if (!res.ok || !res.settings) {
                            setBackupMsg(res.error || 'Não foi possível importar o arquivo.');
                            return;
                          }
                          onUpdateSettings(res.settings);
                          onProfileImported?.();
                          setBackupMsg('Configurações e controles importados com sucesso.');
                        })
                        .catch(() => setBackupMsg('Não foi possível ler o arquivo.'));
                      e.target.value = '';
                    }}
                  />
                </div>
                {backupMsg && (
                  <p className="text-[11px] text-emerald-300">{backupMsg}</p>
                )}
                <p className="text-[10px] text-zinc-400">
                  O código inclui Gráficos, Áudio, Sensibilidade, Mouse, Controle, HUD Mobile e botões.
                  As posições dos botões tocáveis do HUD mobile valem ao reabrir o jogo/partida.
                </p>
              </div>
            </div>
          )}

          {tab === 'audio' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex justify-between">
                  <span className="text-zinc-200">Volume Geral (Master)</span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {Math.round(settings.masterVolume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={settings.masterVolume}
                  onChange={(e) => update('masterVolume', parseFloat(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </div>

              <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex justify-between">
                  <span className="text-zinc-200">Efeitos Sonoros (Tiros / Passos / Veículos)</span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {Math.round(settings.sfxVolume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={settings.sfxVolume}
                  onChange={(e) => update('sfxVolume', parseFloat(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </div>

              <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex justify-between">
                  <span className="text-zinc-200">Trilha Sonora do Lobby</span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {Math.round(settings.musicVolume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={settings.musicVolume}
                  onChange={(e) => update('musicVolume', parseFloat(e.target.value))}
                  className="w-full accent-amber-500"
                />
              </div>

              <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex justify-between">
                  <span className="text-zinc-200">Passos</span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {Math.round((settings.footstepsVolume ?? 1) * 100)}%
                  </span>
                </div>
                <input type="range" min="0" max="1" step="0.05" value={settings.footstepsVolume ?? 1} onChange={(e) => update('footstepsVolume', parseFloat(e.target.value))} className="w-full accent-amber-500" />
              </div>

              <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex justify-between">
                  <span className="text-zinc-200">Armas</span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {Math.round((settings.weaponsVolume ?? 1) * 100)}%
                  </span>
                </div>
                <input type="range" min="0" max="1" step="0.05" value={settings.weaponsVolume ?? 1} onChange={(e) => update('weaponsVolume', parseFloat(e.target.value))} className="w-full accent-amber-500" />
              </div>

              <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex justify-between">
                  <span className="text-zinc-200">Veículos</span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {Math.round((settings.vehiclesVolume ?? 1) * 100)}%
                  </span>
                </div>
                <input type="range" min="0" max="1" step="0.05" value={settings.vehiclesVolume ?? 1} onChange={(e) => update('vehiclesVolume', parseFloat(e.target.value))} className="w-full accent-amber-500" />
              </div>

              <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex justify-between">
                  <span className="text-zinc-200">Avião</span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {Math.round((settings.planeVolume ?? 1) * 100)}%
                  </span>
                </div>
                <input type="range" min="0" max="1" step="0.05" value={settings.planeVolume ?? 1} onChange={(e) => update('planeVolume', parseFloat(e.target.value))} className="w-full accent-amber-500" />
              </div>

              <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex justify-between">
                  <span className="text-zinc-200">Explosões</span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {Math.round((settings.explosionsVolume ?? 1) * 100)}%
                  </span>
                </div>
                <input type="range" min="0" max="1" step="0.05" value={settings.explosionsVolume ?? 1} onChange={(e) => update('explosionsVolume', parseFloat(e.target.value))} className="w-full accent-amber-500" />
              </div>

              <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex justify-between">
                  <span className="text-zinc-200">Ambiente</span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {Math.round((settings.ambientVolume ?? 1) * 100)}%
                  </span>
                </div>
                <input type="range" min="0" max="1" step="0.05" value={settings.ambientVolume ?? 1} onChange={(e) => update('ambientVolume', parseFloat(e.target.value))} className="w-full accent-amber-500" />
              </div>

              <div className="space-y-1.5 border border-white/10 bg-[#10151E] p-3.5">
                <div className="flex justify-between">
                  <span className="text-zinc-200">Interface (UI)</span>
                  <span className="font-mono-tabular font-bold text-amber-400">
                    {Math.round((settings.uiVolume ?? 1) * 100)}%
                  </span>
                </div>
                <input type="range" min="0" max="1" step="0.05" value={settings.uiVolume ?? 1} onChange={(e) => update('uiVolume', parseFloat(e.target.value))} className="w-full accent-amber-500" />
              </div>
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-[#0E131B] px-5 py-3">
          {inMatch && onLeaveMatch ? (
            <button
              type="button"
              onClick={onLeaveMatch}
              className="border border-red-500/45 bg-red-950/60 px-4 py-2 font-display text-xs font-bold tracking-wider text-red-300 uppercase hover:bg-red-900/70"
            >
              Abandonar Partida
            </button>
          ) : (
            <span className="font-mono-tabular text-[11px] text-zinc-400">
              ZONA ZERO <strong className="text-amber-400">v{APP_VERSION}</strong> · FullRipDead
            </span>
          )}

          <button
            type="button"
            onClick={onClose}
            className="bg-amber-500 px-6 py-2 font-display text-xs font-extrabold tracking-widest text-black uppercase hover:bg-amber-400"
          >
            APLICAR E VOLTAR
          </button>
        </div>
      </div>
    </div>
  );
};
