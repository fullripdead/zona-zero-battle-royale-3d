/**
 * Arquivo central de configuração de Game Feel, Física e Movimentação.
 * Todos os valores podem ser ajustados aqui sem mexer na lógica dos controladores.
 */
export const MOVEMENT_CONFIG = {
  // === VELOCIDADES BASE (m/s) ===
  walkSpeed: 7.6,
  sprintSpeed: 15.4,
  omniSprintSideMult: 0.96, // Corrida lateral/diagonal (Omnimovement)
  omniSprintBackMult: 0.9, // Corrida de costas (Omnimovement)
  crouchSpeed: 4.8,
  proneSpeed: 2.9,
  downedSpeed: 2.2,

  // === MULTIPLICADORES E PENALIDADES ===
  adsSpeedMult: 0.68,
  reloadSpeedMult: 0.8,
  healingSpeedMult: 0.54,
  lowHealthThreshold: 32,
  lowHealthSpeedMult: 0.86,
  heavyWeaponMoveMult: 0.89, // Aplicado extra se arma < 0.92

  // === ACELERAÇÃO E DESACELERAÇÃO ===
  groundAccel: 22.5, // Rapidez ao arrancar no chão
  groundDecel: 16.5, // Atrito suave ao soltar as teclas
  airAccel: 7.0, // Controle aéreo responsivo
  airDecel: 1.6,

  // === PULO, GRAVIDADE, COYOTE & BUFFER ===
  jumpVelocity: 8.25,
  gravityUp: 21.5, // Gravidade subindo (arco limpo)
  gravityFall: 30.0, // Gravidade mais pesada na queda (menos flutuante)
  terminalFallSpeed: 40.0, // Velocidade máxima de queda (evita acúmulo em lag)
  coyoteTime: 0.14, // Tolerância para pular após sair de borda (s)
  jumpBufferTime: 0.14, // Buffer se apertar espaço pouco antes de tocar o chão (s)

  // === COLISÃO E DEGRAUS ===
  playerRadius: 0.42,
  stepUpHeight: 0.46, // Altura máxima de degrau subido automaticamente

  // === SLIDE 360° & SLIDE CANCEL (OMNIMOVEMENT WARZONE) ===
  slideMinSpeed: 5.0, // Deslize fluido e responsivo ao mover ou correr
  slideInitialSpeed: 19.8,
  slideDuration: 1.0,
  slideFriction: 1.42, // Mantém deslize longo, suave e sem travar
  slideCooldown: 0.14,
  slideEyeHeight: 0.5,
  slideCancelJumpBoost: 1.14,

  // === DOLPHIN DIVE 360° (OMNIMOVEMENT) ===
  diveHorizontalSpeed: 16.0,
  diveUpVelocity: 4.5,
  diveDuration: 0.62,
  diveCooldown: 0.60,
  diveFovAdd: 9.5,
  diveRollAmount: 0.12,

  // === MANTLE / VAULT (ESCALAR) ===
  vaultDuration: 0.26,
  vaultForwardBoost: 5.2,

  // === LEAN Q/E (INCLINAR ATRÁS DE COBERTURA) ===
  leanAngle: 0.3, // Radianos (~17°): a mira inclina junto com a cabeça
  leanOffset: 0.44, // Deslocamento lateral da cabeça (m)
  leanSpeed: 16.0, // Velocidade da animação de inclinação

  // === CÂMERA, HEAD BOB, FOV & LANDING ===
  eyeHeightStand: 1.64,
  eyeHeightCrouch: 1.06,
  eyeHeightProne: 0.44,
  // Nocauteado de joelhos (tronco caído à frente, apoio das mãos no chão)
  eyeHeightDowned: 0.9,
  stanceLerpSpeed: 16.5,

  headBobFreqWalk: 8.8,
  headBobFreqSprint: 14.2,
  headBobAmpWalk: 0.026,
  headBobAmpSprint: 0.058,
  headBobAmpCrouch: 0.015,

  fovSprintAdd: 6.5,
  fovSlideAdd: 9.0,
  fovDampSpeed: 54.0,

  strafeRollAmount: 0.026,
  slideRollAmount: 0.115,

  // Impacto de pouso
  landingMinVel: 5.5,
  landingDipScale: 0.036,
  landingMaxDip: 0.34,
  landingRecoverySpeed: 11.5,

  // Dano de queda (pulo normal cai a ~8 m/s; só quedas altas machucam)
  fallDamageMinVel: 24.0,
  fallDamageScale: 4.0,
  fallDamageMax: 80,
  // Altura mínima acima do solo para abrir o paraquedas de emergência a pé
  fallParachuteMinHeight: 12.0,

  // === VIEWMODEL (WEAPON SWAY, ADS & RECOIL) ===
  swayAmount: 0.007,
  swayMax: 0.02,
  swaySmoothing: 28.0,
  walkWeaponBobAmp: 0.010,
  weaponRecoilKickBack: 0.064,
  weaponRecoilKickUp: 0.018,
  weaponEquipDuration: 0.34, // Troca em 2 fases: abaixa, troca a malha, sobe
  adsTransitionSpeed: 64.0,
  scopeBreathSwayAmp: 0.00022,

  // === PARAQUEDAS & QUEDA LIVRE (ESTILO GTA + POUSO TÁTICO) ===
  skydiveHorizSpeed: 36.0,
  skydiveDiveSpeed: 46.0,
  skydiveBaseFall: 23.0,
  skydiveFlareFall: 15.5,
  parachuteCruiseSpeed: 21.0,
  parachuteDiveSpeed: 32.0,
  parachuteBrakeSpeed: 8.5,
  parachuteBaseFall: 8.4,
  parachuteDiveFall: 15.0,
  parachuteBrakeFall: 4.8,
  parachuteTurnRate: 2.05,
  parachuteTiltAmount: 0.44,
  landingRollDuration: 0.52,

  // === GANCHO TÁTICO (GRAPPLING HOOK — PRÉDIOS, RELEVO E ÁRVORES) ===
  grappleMaxRange: 78.0,
  grapplePullSpeed: 33.5,
  grappleCooldown: 3.6,
  grappleMaxDuration: 2.8,
  grappleSlingshotUpVel: 11.5,

  // === VEÍCULOS (SUSPENSÃO, DRIFT, HELICÓPTERO & CÂMERA) ===
  vehicleJeepMaxSpeed: 30.0,
  vehicleQuadMaxSpeed: 35.0,
  vehicleBuggyMaxSpeed: 38.5,
  vehicleSuvMaxSpeed: 28.0,
  vehicleJeepAccel: 18.5,
  vehicleQuadAccel: 24.5,
  vehicleBuggyAccel: 26.5,
  vehicleSuvAccel: 16.0,
  vehicleDriftGrip: 4.8, // Menor = mais derrapagem lateral nas curvas
  vehicleRollFactor: 0.14,
  vehiclePitchFactor: 0.055,
  vehicleSuspensionSpring: 52.0,
  vehicleSuspensionDamping: 9.5,
  vehicleCameraLag: 11.5,
  vehicleCameraFollowDelay: 0.72,
  vehicleCameraFollowRate: 2.8,
  vehicleCameraBaseDist: 6.8,
  vehicleCameraSpeedDist: 1.5,
  vehicleCameraFovAdd: 8.5,

  // === ÁGUA & NATAÇÃO ===
  swimSpeed: 4.8,
  swimSprintSpeed: 7.6,
  wadeSpeedMult: 0.78,
  waterAccel: 9.0,
  waterDrag: 5.5,
  swimEyeOffset: 0.36,

  // === HELICÓPTERO TÁTICO ===
  vehicleHeliMaxSpeed: 44.0,
  vehicleHeliAccel: 21.0,
  vehicleHeliAscendSpeed: 15.0,
  vehicleHeliDescendSpeed: 13.0,
  vehicleHeliTurnSpeed: 1.75,
  vehicleHeliMaxAltitude: 158.0,
} as const;
