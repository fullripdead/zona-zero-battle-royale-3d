import * as THREE from 'three';
import type { SkyboxPreset } from '../world/Terrain';
import type { TimeOfDay } from '../types';

/**
 * Ciclo dia/noite configurável.
 *
 * O sol percorre um arco real (6h = nascer, 12h = zênite, 18h = pôr) e a paleta
 * do céu, do sol, da névoa e da exposição é interpolada entre quadros-chave:
 * madrugada azul, amanhecer alaranjado, meio-dia branco, pôr do sol avermelhado
 * e noite azulada com luar fraco. Funciona com o SkyDome atual do projeto
 * (sem trocar o céu nem os materiais existentes).
 */
interface Keyframe {
  hour: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  skyTop: number;
  skyHorizon: number;
  fogColor: number;
  fogDensity: number;
  exposure: number;
  stars: number;
  cloudCoverage: number;
  cloudDarkness: number;
  aurora: number;
}

const NIGHT: Keyframe = {
  hour: 0,
  sunColor: 0x9db8e8,
  sunIntensity: 0.18,
  hemiSky: 0x22304f,
  hemiGround: 0x0c1018,
  hemiIntensity: 0.22,
  skyTop: 0x050914,
  skyHorizon: 0x141c2c,
  fogColor: 0x0d1420,
  fogDensity: 0.0019,
  exposure: 0.98,
  stars: 0.9,
  cloudCoverage: 0.32,
  cloudDarkness: 0.85,
  aurora: 0.0,
};

const KEYFRAMES: Keyframe[] = [
  NIGHT,
  {
    ...NIGHT,
    hour: 5,
    sunColor: 0x7f8fc4,
    sunIntensity: 0.24,
    hemiSky: 0x33456b,
    hemiGround: 0x141720,
    hemiIntensity: 0.3,
    skyTop: 0x0b1426,
    skyHorizon: 0x39435c,
    fogColor: 0x283040,
    fogDensity: 0.00175,
    exposure: 1.0,
    stars: 0.5,
    cloudCoverage: 0.4,
    cloudDarkness: 0.6,
    aurora: 0.05,
  },
  {
    hour: 6.6,
    sunColor: 0xff9a52,
    sunIntensity: 1.05,
    hemiSky: 0xffb27a,
    hemiGround: 0x2a2530,
    hemiIntensity: 0.55,
    skyTop: 0x2a3f6c,
    skyHorizon: 0xf09a5c,
    fogColor: 0xb07a63,
    fogDensity: 0.0017,
    exposure: 1.1,
    stars: 0.08,
    cloudCoverage: 0.48,
    cloudDarkness: 0.15,
    aurora: 0.0,
  },
  {
    hour: 9,
    sunColor: 0xffe3b8,
    sunIntensity: 1.55,
    hemiSky: 0xcfe6ff,
    hemiGround: 0x3e4830,
    hemiIntensity: 0.72,
    skyTop: 0x3c78b4,
    skyHorizon: 0xbad6ec,
    fogColor: 0xa8c3dc,
    fogDensity: 0.0014,
    exposure: 1.05,
    stars: 0,
    cloudCoverage: 0.44,
    cloudDarkness: 0,
    aurora: 0,
  },
  {
    hour: 13,
    sunColor: 0xfff6e6,
    sunIntensity: 1.75,
    hemiSky: 0xcbe4ff,
    hemiGround: 0x3b442b,
    hemiIntensity: 0.78,
    skyTop: 0x2b6cb0,
    skyHorizon: 0x9fc3dc,
    fogColor: 0x8eaac4,
    fogDensity: 0.00125,
    exposure: 1.06,
    stars: 0,
    cloudCoverage: 0.46,
    cloudDarkness: 0,
    aurora: 0,
  },
  {
    hour: 17,
    sunColor: 0xffd8a1,
    sunIntensity: 1.6,
    hemiSky: 0xd8dff0,
    hemiGround: 0x40382c,
    hemiIntensity: 0.7,
    skyTop: 0x3670a8,
    skyHorizon: 0xd6b48c,
    fogColor: 0xb0a18c,
    fogDensity: 0.0014,
    exposure: 1.08,
    stars: 0,
    cloudCoverage: 0.5,
    cloudDarkness: 0.05,
    aurora: 0,
  },
  {
    hour: 18.6,
    sunColor: 0xff7a3c,
    sunIntensity: 1.5,
    hemiSky: 0xffa06a,
    hemiGround: 0x2c2530,
    hemiIntensity: 0.58,
    skyTop: 0x2a294d,
    skyHorizon: 0xe38354,
    fogColor: 0x9c6d63,
    fogDensity: 0.00165,
    exposure: 1.12,
    stars: 0.16,
    cloudCoverage: 0.56,
    cloudDarkness: 0.2,
    aurora: 0.02,
  },
  {
    hour: 20,
    sunColor: 0xc27a9b,
    sunIntensity: 0.5,
    hemiSky: 0x5a4a78,
    hemiGround: 0x1a1720,
    hemiIntensity: 0.38,
    skyTop: 0x161a38,
    skyHorizon: 0x6c4a62,
    fogColor: 0x3b3048,
    fogDensity: 0.0018,
    exposure: 1.04,
    stars: 0.5,
    cloudCoverage: 0.44,
    cloudDarkness: 0.45,
    aurora: 0.12,
  },
  {
    ...NIGHT,
    hour: 22,
    stars: 0.85,
    aurora: 0.08,
  },
  { ...NIGHT, hour: 24 },
];

function lerpColorHex(a: number, b: number, t: number, out: THREE.Color, tmp: THREE.Color): number {
  out.setHex(a);
  tmp.setHex(b);
  return out.lerp(tmp, t).getHex();
}

export class DayNightCycle {
  /** Hora do dia em [0,24). */
  public hour = 13;
  /** Duração de um dia completo em segundos. 1200 s = 20 minutos. */
  public secondsPerDay = 1200;
  public enabled = true;

  private cachedHour = -1;
  private readonly cachedPreset: SkyboxPreset = {
    label: 'Ciclo Dinâmico',
    sunPos: [140, 235, 110],
    sunColor: 0xfff3db,
    sunIntensity: 1.65,
    hemiSky: 0xcbe4ff,
    hemiGround: 0x3b442b,
    hemiIntensity: 0.72,
    skyTop: 0x2b6cb0,
    skyHorizon: 0x93b7d4,
    fogColor: 0x8eaac4,
    fogDensity: 0.0013,
    exposure: 1.06,
    starsIntensity: 0,
    cloudCoverage: 0.46,
    cloudDarkness: 0,
    auroraIntensity: 0,
    moonMode: 0,
  };

  private readonly cA = new THREE.Color();
  private readonly cB = new THREE.Color();

  /** Hora inicial a partir do céu escolhido no menu. */
  public setHourFromPreset(tod: TimeOfDay): void {
    const map: Record<TimeOfDay, number> = {
      morning: 8,
      afternoon: 13,
      sunset: 18.4,
      night: 0.5,
      storm: 14,
      aurora: 23,
      desert_haze: 10.5,
      cyber_dusk: 19.5,
    };
    this.hour = map[tod] ?? 13;
    this.cachedHour = -1;
  }

  /** Avança o relógio. Retorna true quando a paleta mudou o bastante para reaplicar. */
  public advance(dt: number): boolean {
    if (!this.enabled) return false;
    this.hour = (this.hour + (dt * 24) / Math.max(30, this.secondsPerDay)) % 24;
    if (Math.abs(this.hour - this.cachedHour) < 0.004) return false;
    this.cachedHour = this.hour;
    this.buildPreset();
    return true;
  }

  /** Reaplica a paleta mesmo com a hora parada (troca de mapa, retorno do lobby). */
  public refresh(): SkyboxPreset {
    this.cachedHour = this.hour;
    this.buildPreset();
    return this.cachedPreset;
  }

  public getPreset(): SkyboxPreset {
    if (this.cachedHour < 0) this.refresh();
    return this.cachedPreset;
  }

  private buildPreset(): void {
    const h = ((this.hour % 24) + 24) % 24;
    let i = 0;
    while (i < KEYFRAMES.length - 1 && h > KEYFRAMES[i + 1].hour) i++;
    const a = KEYFRAMES[i];
    const b = KEYFRAMES[Math.min(i + 1, KEYFRAMES.length - 1)];
    const span = Math.max(0.0001, b.hour - a.hour);
    const t = THREE.MathUtils.clamp((h - a.hour) / span, 0, 1);
    const mix = (x: number, y: number) => x + (y - x) * t;

    const p = this.cachedPreset;
    p.label = 'Ciclo Dinâmico';
    const tmp = this.cB;
    p.sunColor = lerpColorHex(a.sunColor, b.sunColor, t, this.cA, tmp);
    p.sunIntensity = mix(a.sunIntensity, b.sunIntensity);
    p.hemiSky = lerpColorHex(a.hemiSky, b.hemiSky, t, this.cA, tmp);
    p.hemiGround = lerpColorHex(a.hemiGround, b.hemiGround, t, this.cA, tmp);
    p.hemiIntensity = mix(a.hemiIntensity, b.hemiIntensity);
    p.skyTop = lerpColorHex(a.skyTop, b.skyTop, t, this.cA, tmp);
    p.skyHorizon = lerpColorHex(a.skyHorizon, b.skyHorizon, t, this.cA, tmp);
    p.fogColor = lerpColorHex(a.fogColor, b.fogColor, t, this.cA, tmp);
    p.fogDensity = mix(a.fogDensity, b.fogDensity);
    p.exposure = mix(a.exposure, b.exposure);
    p.starsIntensity = mix(a.stars, b.stars);
    p.cloudCoverage = mix(a.cloudCoverage, b.cloudCoverage);
    p.cloudDarkness = mix(a.cloudDarkness, b.cloudDarkness);
    p.auroraIntensity = mix(a.aurora, b.aurora);

    // Arco do sol: nascer às 6h, zênite às 12h, pôr às 18h. À noite, luar alto.
    const day = h >= 6 && h <= 18;
    const angle = ((h - 6) / 12) * Math.PI;
    const elevation = day ? Math.sin(angle) : 0.55;
    const azimuth = day ? -Math.PI * 0.5 + angle : -Math.PI * 0.5 - (h - 18) * 0.18;
    const radius = 280;
    const cosEl = Math.cos(Math.asin(THREE.MathUtils.clamp(elevation, 0.02, 0.99)));
    const y = Math.max(50, Math.sin(THREE.MathUtils.clamp(elevation, 0.02, 1)) * radius);
    p.sunPos = [Math.cos(azimuth) * cosEl * radius, y, Math.sin(azimuth) * cosEl * radius];
    p.moonMode = day ? 0 : 1;
  }
}
