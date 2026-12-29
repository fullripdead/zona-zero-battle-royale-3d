import React, { useEffect, useRef } from 'react';
import { MAP_HALF, POIS } from '../game/constants';
import { SHOPS } from '../game/world/Shops';
import { HudSnapshot } from '../game/types';

interface MinimapCanvasProps {
  hud: HudSnapshot;
  size: number;
  fullMap?: boolean;
  onMapClick?: (worldX: number, worldZ: number) => void;
}

/**
 * Renderiza o Minimapa ou Mapa Tático Completo em Canvas 2D de alta performance.
 * Exibe regiões, estradas, zona de gás atual, próximo círculo seguro, avião,
 * airdrops, veículos, disparos recentes e ping de marcação.
 */
export const MinimapCanvas: React.FC<MinimapCanvasProps> = ({
  hud,
  size,
  fullMap = false,
  onMapClick,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const staticCacheRef = useRef<{
    canvas: HTMLCanvasElement;
    size: number;
    fullMap: boolean;
    scale: number;
    worldPx: number;
  } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = size;
    const h = size;
    const viewRange = fullMap ? MAP_HALF : 260;
    const centerX = fullMap ? 0 : hud.playerPos.x;
    const centerZ = fullMap ? 0 : hud.playerPos.z;
    const scale = w / (viewRange * 2);

    // Cache estático do mapa (grade, estradas e nomes de POIs) — evita fillText a cada 66ms
    let cache = staticCacheRef.current;
    if (!cache || cache.size !== size || cache.fullMap !== fullMap) {
      const worldPx = fullMap ? w : Math.ceil(MAP_HALF * 2 * scale);
      const off = document.createElement('canvas');
      off.width = worldPx;
      off.height = worldPx;
      const octx = off.getContext('2d');
      if (octx) {
        octx.fillStyle = '#11161d';
        octx.fillRect(0, 0, worldPx, worldPx);

        const toCache = (wx: number, wz: number) => ({
          x: worldPx / 2 + wx * scale,
          y: worldPx / 2 + wz * scale,
        });

        octx.strokeStyle = 'rgba(255,255,255,0.05)';
        octx.lineWidth = 1;
        const step = 200;
        for (let gx = -MAP_HALF; gx <= MAP_HALF; gx += step) {
          const p1 = toCache(gx, -MAP_HALF);
          const p2 = toCache(gx, MAP_HALF);
          octx.beginPath();
          octx.moveTo(p1.x, p1.y);
          octx.lineTo(p2.x, p2.y);
          octx.stroke();
        }
        for (let gz = -MAP_HALF; gz <= MAP_HALF; gz += step) {
          const p1 = toCache(-MAP_HALF, gz);
          const p2 = toCache(MAP_HALF, gz);
          octx.beginPath();
          octx.moveTo(p1.x, p1.y);
          octx.lineTo(p2.x, p2.y);
          octx.stroke();
        }

        octx.strokeStyle = 'rgba(148,163,184,0.28)';
        octx.lineWidth = Math.max(2, 12 * scale);
        const rN = toCache(0, -1040);
        const rS = toCache(0, 1040);
        octx.beginPath();
        octx.moveTo(rN.x, rN.y);
        octx.lineTo(rS.x, rS.y);
        octx.stroke();

        const rW = toCache(-1040, 0);
        const rE = toCache(1040, 0);
        octx.beginPath();
        octx.moveTo(rW.x, rW.y);
        octx.lineTo(rE.x, rE.y);
        octx.stroke();

        POIS.forEach((poi) => {
          const p = toCache(poi.x, poi.z);
          const pr = poi.radius * scale;
          octx.fillStyle = poi.id === 'lake' ? 'rgba(6,182,212,0.22)' : 'rgba(255,255,255,0.06)';
          octx.beginPath();
          octx.arc(p.x, p.y, pr, 0, Math.PI * 2);
          octx.fill();

          octx.strokeStyle = poi.color;
          octx.globalAlpha = 0.45;
          octx.lineWidth = 1.2;
          octx.stroke();
          octx.globalAlpha = 1;

          if (fullMap || pr > 18) {
            octx.fillStyle = '#e4e4e7';
            octx.font = fullMap ? '600 10px "Chakra Petch", sans-serif' : '600 9px "Chakra Petch", sans-serif';
            octx.textAlign = 'center';
            octx.fillText(poi.name.toUpperCase(), p.x, p.y + 3);
          }
        });
      }
      cache = { canvas: off, size, fullMap, scale, worldPx };
      staticCacheRef.current = cache;
    }

    ctx.fillStyle = '#11161d';
    ctx.fillRect(0, 0, w, h);

    if (fullMap) {
      ctx.drawImage(cache.canvas, 0, 0);
    } else {
      const sx = cache.worldPx / 2 + centerX * scale - w / 2;
      const sy = cache.worldPx / 2 + centerZ * scale - h / 2;
      ctx.drawImage(cache.canvas, sx, sy, w, h, 0, 0, w, h);
    }

    const toScreen = (wx: number, wz: number) => ({
      x: w / 2 + (wx - centerX) * scale,
      y: h / 2 + (wz - centerZ) * scale,
    });

    // TDM não tem zona de gás: mostra só a arena e os contatos
    if (!hud.tdm) {
    // Área fora da zona segura atual (overlay azul de alta visibilidade)
    const zCur = toScreen(hud.zone.currentCenterX, hud.zone.currentCenterZ);
    const zCurR = hud.zone.currentRadius * scale;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.arc(zCur.x, zCur.y, Math.max(1, zCurR), 0, Math.PI * 2, true);
    ctx.fillStyle = 'rgba(37, 99, 235, 0.28)';
    ctx.fill();
    ctx.restore();

    // Borda azul do círculo atual
    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(zCur.x, zCur.y, Math.max(1, zCurR), 0, Math.PI * 2);
    ctx.stroke();

    // Próximo círculo seguro (branco tracejado)
    const zNext = toScreen(hud.zone.nextCenterX, hud.zone.nextCenterZ);
    const zNextR = hud.zone.nextRadius * scale;
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(zNext.x, zNext.y, Math.max(1, zNextR), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    }

    // Entidades no mapa (tiros, veículos, airdrops, jogadores LAN)
    hud.mapDots.forEach((dot) => {
      const p = toScreen(dot.x, dot.z);
      if (dot.kind === 'bot_fire') {
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(p.x, p.y, fullMap ? 3.5 : 3, 0, Math.PI * 2);
        ctx.fill();
      } else if (dot.kind === 'vehicle') {
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(p.x - 2.5, p.y - 2.5, 5, 5);
      } else if (dot.kind === 'airdrop') {
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fef3c7';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (dot.kind === 'remote_teammate') {
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (dot.kind === 'remote_player') {
        ctx.fillStyle = '#f43f5e';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3.8, 0, Math.PI * 2);
        ctx.fill();
      } else if (dot.kind === 'boss') {
        ctx.fillStyle = '#a855f7';
        ctx.beginPath();
        ctx.arc(p.x, p.y, fullMap ? 6 : 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else if (dot.kind === 'bigfoot') {
        ctx.fillStyle = '#22d3ee';
        ctx.beginPath();
        ctx.arc(p.x, p.y, fullMap ? 6 : 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else if (dot.kind === 'minotaur') {
        ctx.fillStyle = '#eab308';
        ctx.beginPath();
        ctx.arc(p.x, p.y, fullMap ? 6 : 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else if (dot.kind === 'golem') {
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.arc(p.x, p.y, fullMap ? 6 : 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else if (dot.kind === 'boss_dead') {
        // Onde o boss morreu: círculo escuro com X
        const r = fullMap ? 7 : 6;
        ctx.fillStyle = 'rgba(88,28,135,0.9)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#f3e8ff';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(p.x - r * 0.45, p.y - r * 0.45);
        ctx.lineTo(p.x + r * 0.45, p.y + r * 0.45);
        ctx.moveTo(p.x + r * 0.45, p.y - r * 0.45);
        ctx.lineTo(p.x - r * 0.45, p.y + r * 0.45);
        ctx.stroke();
      } else if (dot.kind === 'creature') {
        ctx.fillStyle = '#fb923c';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - 3.5);
        ctx.lineTo(p.x + 3.5, p.y);
        ctx.lineTo(p.x, p.y + 3.5);
        ctx.lineTo(p.x - 3.5, p.y);
        ctx.closePath();
        ctx.fill();
      } else if (dot.kind === 'uav_enemy') {
        const r = fullMap ? 4.5 : 3.8;
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - r);
        ctx.lineTo(p.x + r, p.y);
        ctx.lineTo(p.x, p.y + r);
        ctx.lineTo(p.x - r, p.y);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    });

    // Lojas do mapa (quadrado âmbar com "R$"): só no modo Battle Royale
    if (!hud.tdm) {
      SHOPS.forEach((shop) => {
        const sp = toScreen(shop.x, shop.z);
        if (sp.x < -10 || sp.y < -10 || sp.x > w + 10 || sp.y > h + 10) return;
        const sr = fullMap ? 6 : 5;
        ctx.fillStyle = '#f59e0b';
        ctx.strokeStyle = '#1c1917';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.rect(sp.x - sr, sp.y - sr, sr * 2, sr * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#1c1917';
        ctx.font = `700 ${fullMap ? 8 : 7}px "Chakra Petch", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('R$', sp.x, sp.y + 0.5);
        ctx.textBaseline = 'alphabetic';
      });
    }

    // Avião C-130 no mapa
    if (hud.planePos) {
      const pp = toScreen(hud.planePos.x, hud.planePos.z);
      ctx.save();
      ctx.translate(pp.x, pp.y);
      ctx.rotate(-hud.planePos.yaw);
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(5, 5);
      ctx.lineTo(0, 2);
      ctx.lineTo(-5, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Parceiros de equipe (Duos / Squad)
    const allies =
      hud.teammates && hud.teammates.length > 0
        ? hud.teammates
        : hud.teammate
          ? [hud.teammate]
          : [];
    for (let i = 0; i < allies.length; i++) {
      const mate = allies[i];
      if (!mate.alive) continue;
      const mp = toScreen(mate.x, mate.z);
      ctx.fillStyle = mate.downed ? '#ef4444' : '#38bdf8';
      ctx.beginPath();
      ctx.arc(mp.x, mp.y, mate.downed ? 5.5 : 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // Ping marcado pelo jogador ou parceiro
    if (hud.pingPos) {
      const gp = toScreen(hud.pingPos.x, hud.pingPos.z);
      const pingCol = hud.pingPos.kind === 'enemy' ? '#ef4444' : '#f59e0b';
      ctx.strokeStyle = pingCol;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(gp.x, gp.y, 6.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = pingCol;
      ctx.beginPath();
      ctx.arc(gp.x, gp.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Jogador + cone de visão
    const pl = toScreen(hud.playerPos.x, hud.playerPos.z);
    ctx.save();
    ctx.translate(pl.x, pl.y);
    ctx.rotate(-hud.playerPos.yaw);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, fullMap ? 22 : 28, -Math.PI * 0.68, -Math.PI * 0.32);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4.5, 5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-4.5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }, [hud, size, fullMap]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!fullMap || !onMapClick || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const wx = (nx - 0.5) * MAP_HALF * 2;
    const wz = (ny - 0.5) * MAP_HALF * 2;
    onMapClick(wx, wz);
  };

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      onClick={handleClick}
      className={`block ${fullMap ? 'cursor-crosshair' : ''}`}
    />
  );
};
