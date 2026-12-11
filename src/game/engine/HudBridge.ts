import type { FastHudTelemetry, RadarObstacleRect } from '../types';
import { computeEffectiveSpread, resolveModifiedWeaponSpec } from '../weapons';
import { computeCompassBearingDeg, computeRelativeBearingDeg } from '../physics';
import { MAP_REGISTRY, resolveMapZone } from '../levelLayout';
import {
  EMPRESS_WORLD_TRANSFORM,
  SADDAR_BUILDINGS,
  SADDAR_PARKS,
  empressLocalToWorld,
} from '../karachiOsmData';
import { formatKeyCodeLabel } from '../inputConfig';
import {
  HOLDOUT_MAX_WAVES,
  getEffectiveReloadScale,
  getEnemyArchetypeDisplayName,
} from '../holdoutDirector';
import { formatRelativeDirectionTag, pushSubtitleCue } from '../accessibility';
import type { EngineContext, ShotHitBatch } from './EngineContext';

export class HudBridge {
  public getObjectiveText(ctx: EngineContext): { title: string; detail: string; progress: string } {
    if (ctx.mode === 'holdout') {
      if (ctx.waveState === 'intermission') {
        const secs = Math.max(1, Math.ceil(ctx.waveCountdownSec));
        return {
          title: `WAVE ${String(ctx.wave).padStart(2, '0')} CLEARED · ARMORY`,
          detail: 'Visit Quartermaster Crate [E] for supplies & perks, or press [N] to deploy',
          progress: `Next wave in ${secs}s`,
        };
      }
      const remaining = ctx.ai.getAliveCount() + ctx.waveRosterQueue.length;
      const total = Math.max(1, ctx.waveTotalCount);
      const cleared = Math.max(0, total - remaining);
      const boss = ctx.ai.getAliveBoss();
      return {
        title: `WAVE ${String(ctx.wave).padStart(2, '0')}/${HOLDOUT_MAX_WAVES} · HOLDOUT`,
        detail: boss
          ? 'Sector Commander deployed — break armor plates and clear perimeter squads'
          : 'Repel incoming perimeter squads and earn credits for the Quartermaster Crate',
        progress: `${cleared}/${total} Hostiles`,
      };
    }

    if (ctx.mapId === 'movement_lab') {
      return {
        title: 'QA · IRONBOUND MOVEMENT LAB',
        detail: '12 calibrated locomotion stations · Press [F6] to toggle Movement Diagnostic HUD & 3D vectors',
        progress: '12 Stations',
      };
    }
    const isKarachi = ctx.mapId === 'karachi_old_city';
    if (ctx.stageIndex === 1) {
      const total = Math.max(1, ctx.ai.getTotalCount(1));
      const rem = ctx.ai.getAliveCount(1);
      return isKarachi
        ? {
            title: '01. Clear Talpur Rd Bazaar',
            detail: 'Eliminate Saddar bazaar ambushers & Empress Forecourt sniper before entering the market',
            progress: `${total - rem}/${total} Hostiles`,
          }
        : {
            title: '01. Clear Outer Courtyard',
            detail: 'Neutralize hostile patrol and Watchtower sniper guarding the logistics yard',
            progress: `${total - rem}/${total} Hostiles`,
          };
    }
    if (ctx.stageIndex === 2) {
      const total = Math.max(1, ctx.ai.getTotalCount(2));
      const rem = ctx.ai.getAliveCount(2);
      if (!ctx.commsUploaded) {
        return isKarachi
          ? {
              title: '02. Breach Empress Market',
              detail: 'Fight into Empress Market Courtyard, climb to the Upper North Gallery & override the Comms Relay [E]',
              progress: rem > 0 ? `${rem} Defenders` : 'Terminal Ready',
            }
          : {
              title: '02. Breach East Warehouse',
              detail: 'Enter via Blast Door [E] or Loading Docks and override the Comms Relay terminal',
              progress: rem > 0 ? `${rem} Defenders` : 'Terminal Ready',
            };
      }
      return isKarachi
        ? {
            title: '02. Clear Market Courtyard & Arcade',
            detail: 'Eliminate remaining defenders inside Empress Market wings & courtyard',
            progress: `${total - rem}/${total} Hostiles`,
          }
        : {
            title: '02. Clear Warehouse Interior',
            detail: 'Eliminate remaining security forces on warehouse floor & upper mezzanine',
            progress: `${total - rem}/${total} Hostiles`,
          };
    }
    const total = Math.max(1, ctx.ai.getTotalCount(3));
    const rem = ctx.ai.getAliveCount(3);
    if (ctx.extractionFinale.active) {
      const secs = Math.max(0, Math.ceil(ctx.extractionFinale.countdownRemaining));
      return {
        title: '03. Helicopter Extraction Inbound',
        detail: ctx.extractionFinale.inZone
          ? isKarachi
            ? 'Hold Jahangir Forecourt pad against Preedy St counter-assault until UH-60 touchdown'
            : 'Hold North Helipad against counter-assault until UH-60 touchdown'
          : isKarachi
            ? 'Return inside the Jahangir Forecourt extraction ring immediately!'
            : 'Return inside the North Helipad extraction ring immediately!',
        progress: secs > 0 ? `T-${secs}s` : 'BOARD HELIPAD',
      };
    }
    if (ctx.extractionFinale.beaconReady) {
      return {
        title: '03. Signal Extraction Chopper',
        detail: isKarachi
          ? 'Move onto Jahangir Forecourt pad along Preedy St and activate the Beacon [E]'
          : 'Move to North Helipad and activate the Extraction Beacon [E]',
        progress: 'Beacon Ready',
      };
    }
    if (rem > 0) {
      return {
        title: '03. Defeat Sector Commander',
        detail: isKarachi
          ? 'Eliminate Sector Commander, escort & drone along Preedy St / Jahangir Forecourt'
          : 'Eliminate Sector Commander, heavy escort, and hunter drone at North Helipad',
        progress: `${total - rem}/${total} Hostiles`,
      };
    }
    return {
      title: isKarachi ? '03. Extract at Jahangir Forecourt' : '03. Extract at North Helipad',
      detail: 'Proceed to the illuminated green evac zone to signal extraction',
      progress: 'Evac Open',
    };
  }

  public getInteractionPrompt(ctx: EngineContext): string | null {
    const interactKey = formatKeyCodeLabel(ctx.settings.keybinds?.interact ?? 'KeyE');
    const isKarachi = ctx.mapId === 'karachi_old_city';
    if (ctx.mode === 'holdout') {
      const distQm = Math.hypot(
        ctx.playerPos.x - ctx.level.quartermasterPos.x,
        ctx.playerPos.z - ctx.level.quartermasterPos.z,
      );
      if (distQm <= 3.6) {
        return `[${interactKey}] Open Quartermaster Armory`;
      }
    }
    if (
      ctx.mode === 'mission' &&
      ctx.stageIndex === 3 &&
      ctx.extractionFinale.beaconReady &&
      !ctx.extractionFinale.active
    ) {
      const distPad = Math.hypot(
        ctx.playerPos.x - ctx.level.evacPadPos.x,
        ctx.playerPos.z - ctx.level.evacPadPos.z,
      );
      if (distPad <= 5.4 && ctx.playerPos.y < 3.0) {
        return `[${interactKey}] Call Extraction Chopper`;
      }
    }
    if (ctx.mode === 'mission' && ctx.stageIndex === 2 && !ctx.commsUploaded) {
      const distTerm = Math.hypot(
        ctx.playerPos.x - ctx.level.commsTerminalPos.x,
        ctx.playerPos.z - ctx.level.commsTerminalPos.z,
      );
      if (distTerm <= 3.35 && Math.abs(ctx.playerPos.y - ctx.level.commsTerminalPos.y) < 2.2) {
        return isKarachi
          ? `[${interactKey}] Override Empress Market Relay`
          : `[${interactKey}] Override Sector 09 Comms Relay`;
      }
    }
    for (const door of ctx.level.doors) {
      const hingeYaw = door.hingeYaw ?? door.closedAngle ?? 0;
      const doorCx = door.hingeX + Math.sin(hingeYaw) * door.width * 0.5;
      const doorCz = door.hingeZ + Math.cos(hingeYaw) * door.width * 0.5;
      const dx = ctx.playerPos.x - doorCx;
      const dz = ctx.playerPos.z - doorCz;
      if (Math.hypot(dx, dz) <= 3.1 && Math.abs(ctx.playerPos.y - 0.14) < 2.2) {
        if (isKarachi) {
          return door.isOpen ? `[${interactKey}] Close Market Gate` : `[${interactKey}] Open Market Gate`;
        }
        return door.isOpen ? `[${interactKey}] Close Blast Door` : `[${interactKey}] Open Blast Door`;
      }
    }
    for (const pk of ctx.level.pickups) {
      if (pk.collected) continue;
      if (
        Math.hypot(ctx.playerPos.x - pk.x, ctx.playerPos.z - pk.z) < 1.85 &&
        Math.abs(ctx.playerPos.y - (pk.y - 0.26)) < 1.6
      ) {
        if (pk.kind === 'armor' && ctx.armor >= ctx.maxArmor) return 'Kevlar Armor Vest Full';
        if (pk.kind === 'medkit' && ctx.health >= ctx.maxHealth) return 'Trauma Health Full';
      }
    }
    return null;
  }

  public registerPlayerHit(
    ctx: EngineContext,
    kind: 'body' | 'head' | 'kill' | 'armor' | 'armor_break',
    batch?: ShotHitBatch,
  ): void {
    if (batch && !batch.hitRegistered) {
      batch.hitRegistered = true;
      ctx.shotsHit++;
    }
    ctx.hitMarkerType = kind;
    ctx.hitMarkerTimer = kind === 'kill' || kind === 'armor_break' ? 0.3 : 0.16;
    ctx.audio.playHitmarker(kind === 'head', kind === 'kill', kind);
    if (kind === 'head') {
      ctx.audio.playHeadshotCrunch();
    }
    if (kind === 'armor_break') {
      ctx.audio.playArmorBreak();
    }
  }

  public recordPlayerKillCallout(ctx: EngineContext, isHeadshot: boolean): void {
    ctx.multiKillCount = ctx.multiKillWindow > 0 ? ctx.multiKillCount + 1 : 1;
    ctx.multiKillWindow = 4.6;
    if (ctx.multiKillCount >= 4) {
      ctx.combatCallout = { label: 'QUAD ELIMINATION', tone: 'gold' };
      ctx.combatCalloutTimer = 1.75;
    } else if (ctx.multiKillCount === 3) {
      ctx.combatCallout = { label: 'TRIPLE ELIMINATION', tone: 'gold' };
      ctx.combatCalloutTimer = 1.65;
    } else if (ctx.multiKillCount === 2) {
      ctx.combatCallout = { label: 'DOUBLE ELIMINATION', tone: 'gold' };
      ctx.combatCalloutTimer = 1.5;
    } else if (isHeadshot) {
      ctx.combatCallout = { label: 'HEADSHOT KILL', tone: 'red' };
      ctx.combatCalloutTimer = 1.3;
    }
  }

  public pushKillFeedEntry(ctx: EngineContext, text: string, isHeadshot: boolean): void {
    ctx.killFeed.unshift({
      id: ++ctx.killFeedSeq,
      text,
      isHeadshot,
      timestamp: ctx.elapsedSec,
    });
    if (ctx.killFeed.length > 4) ctx.killFeed.pop();
  }

  public pushAudioSubtitle(
    ctx: EngineContext,
    params: {
      key: string;
      label: string;
      srcX?: number;
      srcZ?: number;
      tone?: 'neutral' | 'warning' | 'danger' | 'info';
      durationSec?: number;
    },
  ): void {
    if (ctx.settings.subtitlesEnabled === false) return;
    let direction: string | null = null;
    let distanceM: number | null = null;
    if (params.srcX !== undefined && params.srcZ !== undefined) {
      const tag = formatRelativeDirectionTag(
        params.srcX,
        params.srcZ,
        ctx.playerPos.x,
        ctx.playerPos.z,
        ctx.playerYaw,
      );
      direction = tag.direction;
      distanceM = tag.distanceM;
    }
    ctx.subtitleSeq = pushSubtitleCue(ctx.subtitleCues, ctx.subtitleSeq, {
      key: params.key,
      label: params.label,
      direction,
      distanceM,
      tone: params.tone,
      durationSec: params.durationSec,
    });
  }

  private rebuildRadarObstacles(ctx: EngineContext): void {
    const isKarachi = ctx.mapId === 'karachi_old_city';
    const empRotDeg = Number((-((EMPRESS_WORLD_TRANSFORM.yawRad * 180) / Math.PI)).toFixed(1));
    const empNorth = empressLocalToWorld(0, -24);
    const empSouth = empressLocalToWorld(0, 20);
    const empWest = empressLocalToWorld(-27.5, -2);
    const empEast = empressLocalToWorld(27.5, -2);
    const empFountain = empressLocalToWorld(0, -2);

    const isLab = ctx.mapId === 'movement_lab';
    const rects: RadarObstacleRect[] = isKarachi
      ? [
          // Rotated Empress Market four wings (open courtyard center)
          { x: empNorth.x, z: empNorth.z, w: 70, d: 14, rotDeg: empRotDeg, kind: 'building' },
          { x: empSouth.x, z: empSouth.z, w: 70, d: 14, rotDeg: empRotDeg, kind: 'building' },
          { x: empWest.x, z: empWest.z, w: 15, d: 30, rotDeg: empRotDeg, kind: 'building' },
          { x: empEast.x, z: empEast.z, w: 15, d: 30, rotDeg: empRotDeg, kind: 'building' },
          { x: empFountain.x, z: empFountain.z, w: 6.2, d: 6.2, rotDeg: empRotDeg, kind: 'cover' },
          {
            x: Number(ctx.level.evacPadPos.x.toFixed(1)),
            z: Number(ctx.level.evacPadPos.z.toFixed(1)),
            w: 12,
            d: 12,
            kind: 'helipad',
          },
        ]
      : isLab
        ? []
        : [
            { x: 42, z: 0, w: 40, d: 44, kind: 'building' },
            { x: 56.7, z: -15, w: 9.4, d: 10, kind: 'cover' },
            { x: -8, z: -6, w: 4.8, d: 4.8, kind: 'building' },
            { x: -50, z: -34, w: 5.8, d: 5.8, kind: 'building' },
            { x: -50, z: -46, w: 5.8, d: 5.8, kind: 'building' },
            { x: 0, z: -56, w: 12.8, d: 12.8, kind: 'helipad' },
          ];

    if (isKarachi) {
      for (const b of SADDAR_BUILDINGS) {
        if (b.role === 'horizon_massing' || b.id === 'empress_market') continue;
        rects.push({
          x: Number(b.cx.toFixed(1)),
          z: Number(b.cz.toFixed(1)),
          w: Number(b.width.toFixed(1)),
          d: Number(b.depth.toFixed(1)),
          rotDeg: Number((-((b.yawRad * 180) / Math.PI)).toFixed(1)),
          kind: 'building',
        });
      }
      for (const p of SADDAR_PARKS) {
        rects.push({
          x: Number(p.cx.toFixed(1)),
          z: Number(p.cz.toFixed(1)),
          w: Number(p.width.toFixed(1)),
          d: Number(p.depth.toFixed(1)),
          rotDeg: Number((-((p.yawRad * 180) / Math.PI)).toFixed(1)),
          kind: 'cover',
        });
      }
    }

    for (const door of ctx.level.doors) {
      const angle = door.isOpen ? door.openAngle : door.closedAngle;
      const cx = door.hingeX + Math.sin(angle) * (door.width * 0.5);
      const cz = door.hingeZ + Math.cos(angle) * (door.width * 0.5);
      rects.push({
        x: Number(cx.toFixed(1)),
        z: Number(cz.toFixed(1)),
        w: 0.45,
        d: Number(door.width.toFixed(1)),
        rotDeg: Number((-((angle * 180) / Math.PI)).toFixed(1)),
        kind: 'door',
      });
    }

    for (const d of ctx.level.destructibles) {
      if (d.destroyed || d.kind === 'glass') continue;
      rects.push({
        x: Number(d.x.toFixed(1)),
        z: Number(d.z.toFixed(1)),
        w: d.kind === 'crate' ? 1.3 : 0.9,
        d: d.kind === 'crate' ? 1.3 : 0.9,
        kind: 'destructible',
      });
    }

    const maxRects = isKarachi ? 96 : 72;
    const empCos = Math.cos(EMPRESS_WORLD_TRANSFORM.yawRad);
    const empSin = Math.sin(EMPRESS_WORLD_TRANSFORM.yawRad);
    for (const c of ctx.level.colliders) {
      if (!c.blocksMovement || !c.blocksBullets || c.destructibleId || c.doorId) continue;
      if (c.minY > 1.8 || c.maxY < 0.7) continue;
      const w = c.obb ? c.obb.hx * 2 : c.maxX - c.minX;
      const d = c.obb ? c.obb.hz * 2 : c.maxZ - c.minZ;
      if (w > 22 || d > 22) continue;
      if (w < 1.1 && d < 1.1) continue;
      const cx = c.obb ? c.obb.cx : (c.minX + c.maxX) * 0.5;
      const cz = c.obb ? c.obb.cz : (c.minZ + c.maxZ) * 0.5;
      // Skip small interior wall segments already covered inside main landmark footprints
      if (!isKarachi && cx > 22.8 && cx < 61.2 && cz > -21.2 && cz < 21.2 && w < 2.2 && d < 2.2) continue;
      if (isKarachi) {
        const edx = cx - EMPRESS_WORLD_TRANSFORM.cx;
        const edz = cz - EMPRESS_WORLD_TRANSFORM.cz;
        const elx = edx * empCos - edz * empSin;
        const elz = edx * empSin + edz * empCos;
        if (Math.abs(elx) < 36 && elz > -32 && elz < 28 && w < 2.2 && d < 2.2) continue;
      }
      if (rects.length < maxRects) {
        const rotDeg = c.obb
          ? Number((-((Math.atan2(c.obb.sinYaw, c.obb.cosYaw) * 180) / Math.PI)).toFixed(1))
          : 0;
        rects.push({
          x: Number(cx.toFixed(1)),
          z: Number(cz.toFixed(1)),
          w: Number(w.toFixed(1)),
          d: Number(d.toFixed(1)),
          rotDeg: rotDeg !== 0 ? rotDeg : undefined,
          kind: c.maxY > 3.2 ? 'building' : 'cover',
        });
      }
    }

    ctx.radarObstacleCache = rects;
    ctx.radarObstaclesDirty = false;
  }

  public computeFastHudTelemetry(ctx: EngineContext): FastHudTelemetry {
    const slot = ctx.weapons[ctx.activeSlotIndex];
    const spec = resolveModifiedWeaponSpec(slot.id, ctx.settings.weaponMods);
    const horizSpeed = Math.hypot(ctx.playerVel.x, ctx.playerVel.z);
    const spreadRad = computeEffectiveSpread(spec, {
      isAds: ctx.isAds,
      isCrouching: ctx.isCrouching,
      isProne: ctx.isProne,
      moveSpeedRatio: horizSpeed / 6.2,
      recoilBloom: ctx.recoilBloom,
    });
    const effectiveReloadTime = Math.max(
      0.25,
      spec.reloadTime * getEffectiveReloadScale(ctx.upgrades, ctx.perks),
    );
    const grenadeCookPct = ctx.grenadeCookActive
      ? Math.max(0.04, Math.min(1, 1 - ctx.grenadeCookTimer / Math.max(0.1, ctx.grenadeCookMaxFuse)))
      : 0;
    const hitMarkerMax =
      ctx.hitMarkerType === 'kill' || ctx.hitMarkerType === 'armor_break' ? 0.3 : 0.16;
    const hitMarkerAlpha =
      ctx.hitMarkerType !== 'none' && ctx.hitMarkerTimer > 0
        ? Math.max(0, Math.min(1, ctx.hitMarkerTimer / hitMarkerMax))
        : 0;
    return {
      crosshairSpreadPx: Number(Math.max(4, Math.min(48, spreadRad * 620)).toFixed(1)),
      reloadProgress: ctx.isReloading
        ? Number(Math.max(0, Math.min(1, 1 - ctx.reloadTimer / effectiveReloadTime)).toFixed(3))
        : 0,
      isReloading: ctx.isReloading,
      grenadeCookPct: Number(grenadeCookPct.toFixed(3)),
      barrelBlocked: ctx.barrelBlocked,
      hitMarkerType: ctx.hitMarkerType,
      hitMarkerAlpha: Number(hitMarkerAlpha.toFixed(2)),
    };
  }

  public pushHudSnapshot(ctx: EngineContext): void {
    if (ctx.radarObstaclesDirty || ctx.radarObstacleCache.length === 0) {
      this.rebuildRadarObstacles(ctx);
    }

    const slot = ctx.weapons[ctx.activeSlotIndex];
    const spec = resolveModifiedWeaponSpec(slot.id, ctx.settings.weaponMods);
    const obj = this.getObjectiveText(ctx);
    const horizSpeed = Math.hypot(ctx.playerVel.x, ctx.playerVel.z);
    const spreadRad = computeEffectiveSpread(spec, {
      isAds: ctx.isAds,
      isCrouching: ctx.isCrouching,
      isProne: ctx.isProne,
      moveSpeedRatio: horizSpeed / 6.2,
      recoilBloom: ctx.recoilBloom,
    });

    let incomingFragDist: number | null = null;
    for (let i = 0; i < ctx.activeGrenades.length; i++) {
      const g = ctx.activeGrenades[i];
      if (g.kind !== 'frag') continue;
      if (g.owner === 'player' && g.fuseTimer > 1.05) continue;
      const d = Math.hypot(g.x - ctx.playerPos.x, g.z - ctx.playerPos.z);
      if (d <= 8.5 && (incomingFragDist === null || d < incomingFragDist)) {
        incomingFragDist = Number(d.toFixed(1));
      }
    }

    // Active tactical objective beacon coordinates
    let objX = 0;
    let objZ = 9.5;
    let objLabel = 'OBJECTIVE';
    const findNearestStageEnemy = (stageGroup?: number) => {
      let best = null;
      let bestDist = Infinity;
      for (const e of ctx.ai.enemies) {
        if (e.state === 'dead') continue;
        if (stageGroup !== undefined && e.stageGroup !== stageGroup) continue;
        const d = Math.hypot(e.x - ctx.playerPos.x, e.z - ctx.playerPos.z);
        if (d < bestDist) {
          bestDist = d;
          best = e;
        }
      }
      return best;
    };

    if (ctx.mapId === 'movement_lab') {
      objX = 0;
      objZ = 0;
      objLabel = 'LAB PAD';
    } else if (ctx.mode === 'holdout') {
      if (ctx.waveState === 'intermission') {
        objX = ctx.level.quartermasterPos.x;
        objZ = ctx.level.quartermasterPos.z;
        objLabel = 'ARMORY';
      } else {
        const target = findNearestStageEnemy();
        if (target) {
          objX = target.x;
          objZ = target.z;
          objLabel = 'HOSTILE';
        } else {
          objX = ctx.level.quartermasterPos.x;
          objZ = ctx.level.quartermasterPos.z;
          objLabel = 'ARMORY';
        }
      }
    } else if (ctx.stageIndex === 1) {
      const target = findNearestStageEnemy(1);
      if (target) {
        objX = target.x;
        objZ = target.z;
      }
      objLabel = 'HOSTILE';
    } else if (ctx.stageIndex === 2) {
      if (!ctx.commsUploaded) {
        objX = ctx.level.commsTerminalPos.x;
        objZ = ctx.level.commsTerminalPos.z;
        objLabel = 'RELAY';
      } else {
        const target = findNearestStageEnemy(2);
        if (target) {
          objX = target.x;
          objZ = target.z;
        }
        objLabel = 'WAREHOUSE';
      }
    } else {
      const target = findNearestStageEnemy(3);
      if (target) {
        objX = target.x;
        objZ = target.z;
        objLabel = 'SQUAD';
      } else {
        objX = ctx.level.evacPadPos.x;
        objZ = ctx.level.evacPadPos.z;
        objLabel = 'EVAC';
      }
    }

    const objectiveBeacon = {
      x: Number(objX.toFixed(1)),
      z: Number(objZ.toFixed(1)),
      distM: Math.round(Math.hypot(objX - ctx.playerPos.x, objZ - ctx.playerPos.z)),
      relDeg: Number(
        computeRelativeBearingDeg(ctx.playerPos.x, ctx.playerPos.z, ctx.playerYaw, objX, objZ).toFixed(1),
      ),
      label: objLabel,
    };

    const compassThreats = ctx.recentEnemyShots.slice(0, 5).map((s) => ({
      id: s.id,
      relDeg: Number(
        computeRelativeBearingDeg(ctx.playerPos.x, ctx.playerPos.z, ctx.playerYaw, s.x, s.z).toFixed(1),
      ),
      age: Number(s.age.toFixed(2)),
    }));

    const radarContacts: {
      x: number;
      z: number;
      y?: number;
      elev?: 'up' | 'down' | 'level';
      kind: 'hostile' | 'pickup' | 'quartermaster';
      age: number;
    }[] = [];
    if (ctx.mode === 'holdout') {
      radarContacts.push({
        x: Number(ctx.level.quartermasterPos.x.toFixed(1)),
        z: Number(ctx.level.quartermasterPos.z.toFixed(1)),
        kind: 'quartermaster',
        age: 0,
      });
    }
    for (const s of ctx.recentEnemyShots) {
      radarContacts.push({ x: Number(s.x.toFixed(1)), z: Number(s.z.toFixed(1)), kind: 'hostile', age: s.age });
    }
    const radarRange = ctx.mapId === 'karachi_old_city' ? 76 : 52;
    for (const e of ctx.ai.enemies) {
      if (e.state === 'dead' || !e.alerted) continue;
      const distE = Math.hypot(e.x - ctx.playerPos.x, e.z - ctx.playerPos.z);
      if (distE < radarRange && !radarContacts.some((rc) => Math.hypot(rc.x - e.x, rc.z - e.z) < 2.2)) {
        const dy = e.y - ctx.playerPos.y;
        const elev = Math.abs(dy) > 2.2 ? (dy > 0 ? 'up' : 'down') : 'level';
        radarContacts.push({
          x: Number(e.x.toFixed(1)),
          z: Number(e.z.toFixed(1)),
          y: Number(e.y.toFixed(1)),
          elev,
          kind: 'hostile',
          age: 0.4,
        });
      }
    }
    for (const pk of ctx.level.pickups) {
      if (!pk.collected) {
        radarContacts.push({ x: pk.x, z: pk.z, y: pk.y, kind: 'pickup', age: 0 });
      }
    }

    const aliveBoss = ctx.ai.getAliveBoss();
    const bossEngaged =
      aliveBoss !== null &&
      (ctx.mode === 'holdout' ||
        ctx.stageIndex === 3 ||
        aliveBoss.alerted ||
        aliveBoss.hp < aliveBoss.maxHp ||
        aliveBoss.armor < aliveBoss.maxArmor);
    const bossHud = bossEngaged
      ? {
          name: getEnemyArchetypeDisplayName(aliveBoss.archetype),
          hpPct: Math.max(0, Math.min(100, Math.round((aliveBoss.hp / Math.max(1, aliveBoss.maxHp)) * 100))),
          armorPct: Math.max(
            0,
            Math.min(100, Math.round((aliveBoss.armor / Math.max(1, aliveBoss.maxArmor)) * 100)),
          ),
        }
      : null;

    const effectiveReloadTime = Math.max(
      0.25,
      spec.reloadTime * getEffectiveReloadScale(ctx.upgrades, ctx.perks),
    );
    const nearQuartermaster =
      ctx.mode === 'holdout' &&
      Math.hypot(
        ctx.playerPos.x - ctx.level.quartermasterPos.x,
        ctx.playerPos.z - ctx.level.quartermasterPos.z,
      ) <= 3.6;

    ctx.callbacks.onHudUpdate({
      phase: ctx.phase,
      mode: ctx.mode,
      mapId: ctx.mapId,
      mapBoundsExtent: MAP_REGISTRY[ctx.mapId].radarHalfExtent,
      perspective: ctx.settings.perspective,
      health: Math.round(ctx.health),
      maxHealth: ctx.maxHealth,
      armor: Math.round(ctx.armor),
      maxArmor: ctx.maxArmor,
      stamina: Math.round(ctx.stamina),
      isCrouching: ctx.isCrouching,
      isProne: ctx.isProne,
      isSprinting: ctx.isSprinting,
      isAds: ctx.isAds,
      isHoldingBreath: ctx.isHoldingBreath,
      isReloading: ctx.isReloading,
      reloadProgress: ctx.isReloading
        ? Math.max(0, Math.min(1, 1 - ctx.reloadTimer / effectiveReloadTime))
        : 0,
      leanAmount: Number(ctx.leanBlend.toFixed(2)),
      canVault: ctx.canVaultNow,
      fragCount: ctx.fragCount,
      smokeCount: ctx.smokeCount,
      flashCount: ctx.flashCount,
      activeGrenadeType: ctx.activeGrenadeType,
      activeWeaponId: slot.id,
      activeSlot:
        slot.id === 'ar'
          ? 1
          : slot.id === 'smg'
            ? 2
            : slot.id === 'shotgun'
              ? 3
              : slot.id === 'sniper'
                ? 4
                : 5,
      weapons: ctx.weapons.map((w) => ({ ...w })),
      objectiveTitle: obj.title,
      objectiveDetail: obj.detail,
      objectiveProgress: obj.progress,
      stageIndex: ctx.stageIndex,
      kills: ctx.kills,
      headshots: ctx.headshots,
      enemiesRemaining:
        ctx.mode === 'holdout'
          ? ctx.ai.getAliveCount() + ctx.waveRosterQueue.length
          : ctx.ai.getAliveCount(),
      interactionPrompt: ctx.phase === 'playing' ? this.getInteractionPrompt(ctx) : null,
      pointerLocked: ctx.pointerLocked,
      crosshairSpreadPx: Math.round(Math.max(4, Math.min(48, spreadRad * 620))),
      hitMarkerType: ctx.hitMarkerType,
      damageFlash: ctx.damageFlash,
      suppressionFlash: ctx.suppressionFlash,
      flashBlindAlpha: Number(ctx.flashBlindAlpha.toFixed(3)),
      incomingFragDist,
      headingDeg: computeCompassBearingDeg(ctx.playerYaw),
      playerX: Number(ctx.playerPos.x.toFixed(1)),
      playerZ: Number(ctx.playerPos.z.toFixed(1)),
      currentZone: resolveMapZone(ctx.mapId, ctx.playerPos.x, ctx.playerPos.y, ctx.playerPos.z),
      objectiveBeacon,
      aimedTarget: ctx.aimedTarget,
      bossHud,
      compassThreats,
      radarContacts,
      radarObstacles: ctx.radarObstacleCache,
      barrelBlocked: ctx.barrelBlocked,
      grenadeCookPct: ctx.grenadeCookActive
        ? Number(Math.max(0.04, Math.min(1, 1 - ctx.grenadeCookTimer / Math.max(0.1, ctx.grenadeCookMaxFuse))).toFixed(2))
        : 0,
      crouchMode: ctx.settings.crouchMode ?? 'hold',
      weaponMods: ctx.settings.weaponMods,
      extractionFinale:
        ctx.mode === 'mission' && ctx.stageIndex === 3
          ? {
              active: ctx.extractionFinale.active,
              countdownRemaining: Number(ctx.extractionFinale.countdownRemaining.toFixed(1)),
              totalDuration: ctx.extractionFinale.totalDuration,
              beaconReady: ctx.extractionFinale.beaconReady,
              inZone: ctx.extractionFinale.inZone,
              chopperAltitudeM: ctx.extractionFinale.chopperAltitudeM,
            }
          : null,
      commanderPhase: aliveBoss?.commanderPhase ?? 1,
      pickupNotice: ctx.pickupNotice,
      stageBanner: ctx.stageBanner,
      combatCallout: ctx.combatCallout,
      damageDirectionAngle: ctx.damageDirectionAngle,
      killFeed: [...ctx.killFeed],
      elapsedSec: Math.round(ctx.elapsedSec),
      shotsFired: ctx.shotsFired,
      shotsHit: ctx.shotsHit,
      gamepadConnected: ctx.gamepadConnected,
      wave: ctx.wave,
      maxWaves: HOLDOUT_MAX_WAVES,
      waveState: ctx.waveState,
      waveCountdownSec: Number(ctx.waveCountdownSec.toFixed(1)),
      credits: ctx.credits,
      score: ctx.score,
      directorPhase: ctx.director.phase,
      directorIntensity: Number(ctx.director.intensity.toFixed(2)),
      dailySeed: ctx.dailySeed,
      shopOpen: ctx.shopOpen,
      nearQuartermaster,
      upgrades: { ...ctx.upgrades },
      perks: [...ctx.perks],
      subtitles: ctx.subtitleCues.map((c) => ({ ...c })),
      colorBlindMode: ctx.settings.colorBlindMode ?? 'off',
      bloodIntensity: ctx.settings.bloodIntensity ?? 1,
    });
  }
}
