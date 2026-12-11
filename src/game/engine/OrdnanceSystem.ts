import * as THREE from 'three';
import type { GrenadeType } from '../types';
import {
  computeBlastFalloffDamage,
  hasLineOfSight,
  raycastBoxes,
  resolveGroundSupportY,
} from '../physics';
import { computeFlashbangIntensity, getEnemyArchetypeDisplayName } from '../holdoutDirector';
import { createGrenadeMesh } from '../models';
import type { ActiveGrenade, EngineContext } from './EngineContext';
import type { HudBridge } from './HudBridge';
import type { MissionController } from './MissionController';

const _v3A = new THREE.Vector3();
const _v3B = new THREE.Vector3();
const _v3C = new THREE.Vector3();
const _aimEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _aimQuat = new THREE.Quaternion();
const GRENADE_ARC_POINTS = 24;

export type PlayerDamageCallback = (rawAmount: number, srcX: number, srcZ: number) => void;

export class OrdnanceSystem {
  private selectAvailableGrenade(ctx: EngineContext): GrenadeType | null {
    const order: GrenadeType[] = ['frag', 'smoke', 'flash'];
    const countOf = (k: GrenadeType): number =>
      k === 'frag' ? ctx.fragCount : k === 'smoke' ? ctx.smokeCount : ctx.flashCount;

    const kind = ctx.activeGrenadeType;
    if (countOf(kind) > 0) return kind;
    const startIdx = order.indexOf(kind);
    for (let step = 1; step < order.length; step++) {
      const candidate = order[(startIdx + step) % order.length];
      if (countOf(candidate) > 0) return candidate;
    }
    return null;
  }

  private ensureArcLine(ctx: EngineContext): THREE.Line {
    if (ctx.grenadeArcLine) return ctx.grenadeArcLine;
    const positions = new Float32Array(GRENADE_ARC_POINTS * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    line.visible = false;
    ctx.scene.add(line);
    ctx.grenadeArcLine = line;
    return line;
  }

  public beginGrenadeCook(ctx: EngineContext, hudBridge: HudBridge): void {
    if (ctx.phase !== 'playing' || ctx.shopOpen || ctx.health <= 0 || ctx.vaultState) return;
    if (ctx.grenadeCookActive) return;

    const kind = this.selectAvailableGrenade(ctx);
    if (!kind) {
      ctx.audio.playDryFire();
      return;
    }

    ctx.activeGrenadeType = kind;
    ctx.grenadeCookMaxFuse = kind === 'frag' ? 2.15 : kind === 'flash' ? 1.35 : 1.25;
    ctx.grenadeCookTimer = ctx.grenadeCookMaxFuse;
    ctx.grenadeCookActive = true;
    ctx.inspectTimer = 0;
    ctx.audio.playGrenadePinPull();
    const arc = this.ensureArcLine(ctx);
    arc.visible = true;
    this.updateGrenadeCook(ctx, hudBridge, 0);
    hudBridge.pushHudSnapshot(ctx);
  }

  public updateGrenadeCook(ctx: EngineContext, hudBridge: HudBridge, dt: number): void {
    if (!ctx.grenadeCookActive) {
      if (ctx.grenadeArcLine) ctx.grenadeArcLine.visible = false;
      return;
    }
    if (ctx.phase !== 'playing' || ctx.shopOpen || ctx.health <= 0 || ctx.vaultState) {
      this.cancelGrenadeCook(ctx);
      return;
    }

    ctx.grenadeCookTimer -= dt;
    if (ctx.grenadeCookTimer <= 0) {
      this.releaseGrenadeCook(ctx, hudBridge);
      return;
    }

    const arc = this.ensureArcLine(ctx);
    arc.visible = true;
    const mat = arc.material as THREE.LineBasicMaterial;
    const cookPct = 1 - Math.max(0, ctx.grenadeCookTimer / Math.max(0.1, ctx.grenadeCookMaxFuse));
    mat.color.setHex(cookPct > 0.72 ? 0xff5a36 : cookPct > 0.45 ? 0xf59e0b : 0x38bdf8);

    _aimEuler.set(ctx.aimPitch, ctx.aimYaw, 0, 'YXZ');
    _aimQuat.setFromEuler(_aimEuler);
    const camDir = _v3B.set(0, 0, -1).applyQuaternion(_aimQuat).normalize();
    const camRight = _v3C.set(1, 0, 0).applyQuaternion(_aimQuat).normalize();
    const origin = _v3A
      .copy(ctx.camera.position)
      .addScaledVector(camDir, 0.55)
      .addScaledVector(camRight, 0.22);
    if (ctx.settings.perspective === 'tps') {
      origin.set(
        ctx.playerPos.x + camDir.x * 0.55 + camRight.x * 0.25,
        ctx.playerPos.y + ctx.crouchCamY - 0.14,
        ctx.playerPos.z + camDir.z * 0.55 + camRight.z * 0.25,
      );
    }

    const throwSpeed = 19.5;
    let px = origin.x;
    let py = origin.y;
    let pz = origin.z;
    const vx = camDir.x * throwSpeed + ctx.playerVel.x * 0.35;
    let vy = camDir.y * throwSpeed + 4.3;
    const vz = camDir.z * throwSpeed + ctx.playerVel.z * 0.35;

    const posAttr = arc.geometry.attributes.position as THREE.BufferAttribute;
    posAttr.setXYZ(0, px, py, pz);
    let stopped = false;
    const stepDt = 0.065;

    for (let i = 1; i < GRENADE_ARC_POINTS; i++) {
      if (stopped) {
        posAttr.setXYZ(i, px, py, pz);
        continue;
      }
      vy -= 17.5 * stepDt;
      const sx = vx * stepDt;
      const sy = vy * stepDt;
      const sz = vz * stepDt;
      const segLen = Math.hypot(sx, sy, sz);
      if (segLen > 1e-4) {
        const inv = 1 / segLen;
        const hit = raycastBoxes(
          px,
          py,
          pz,
          sx * inv,
          sy * inv,
          sz * inv,
          segLen + 0.06,
          ctx.level.colliders,
        );
        if (hit) {
          px = hit.pointX + hit.normalX * 0.07;
          py = hit.pointY + hit.normalY * 0.07;
          pz = hit.pointZ + hit.normalZ * 0.07;
          stopped = true;
          posAttr.setXYZ(i, px, py, pz);
          continue;
        }
      }
      px += sx;
      py += sy;
      pz += sz;
      const floorY = resolveGroundSupportY(px, py + 0.35, pz, 0.12, ctx.level.colliders, 0).groundY;
      if (py <= floorY + 0.07) {
        py = floorY + 0.07;
        stopped = true;
      }
      posAttr.setXYZ(i, px, py, pz);
    }
    posAttr.needsUpdate = true;
  }

  public releaseGrenadeCook(ctx: EngineContext, hudBridge: HudBridge): void {
    if (!ctx.grenadeCookActive) return;
    const remainingFuse = Math.max(0.08, ctx.grenadeCookTimer);
    ctx.grenadeCookActive = false;
    ctx.grenadeCookTimer = 0;
    if (ctx.grenadeArcLine) {
      ctx.grenadeArcLine.visible = false;
    }
    this.throwGrenade(ctx, hudBridge, remainingFuse);
  }

  public cancelGrenadeCook(ctx: EngineContext): void {
    ctx.grenadeCookActive = false;
    ctx.grenadeCookTimer = 0;
    if (ctx.grenadeArcLine) {
      ctx.grenadeArcLine.visible = false;
    }
  }

  public throwGrenade(ctx: EngineContext, hudBridge: HudBridge, customFuseSec?: number): void {
    const kind = this.selectAvailableGrenade(ctx);
    if (!kind) {
      ctx.audio.playDryFire();
      return;
    }

    if (kind === 'frag') ctx.fragCount--;
    else if (kind === 'smoke') ctx.smokeCount--;
    else ctx.flashCount--;
    ctx.activeGrenadeType = kind;
    ctx.grenadeThrowAnimTimer = 0.28;
    ctx.inspectTimer = 0;
    ctx.audio.playGrenadeThrow();

    _aimEuler.set(ctx.aimPitch, ctx.aimYaw, 0, 'YXZ');
    _aimQuat.setFromEuler(_aimEuler);
    const camDir = _v3B.set(0, 0, -1).applyQuaternion(_aimQuat).normalize();
    const camRight = _v3C.set(1, 0, 0).applyQuaternion(_aimQuat).normalize();
    const spawnPos = _v3A
      .copy(ctx.camera.position)
      .addScaledVector(camDir, 0.55)
      .addScaledVector(camRight, 0.22);
    if (ctx.settings.perspective === 'tps') {
      spawnPos.set(
        ctx.playerPos.x + camDir.x * 0.55 + camRight.x * 0.25,
        ctx.playerPos.y + ctx.crouchCamY - 0.14,
        ctx.playerPos.z + camDir.z * 0.55 + camRight.z * 0.25,
      );
    }

    const mesh = createGrenadeMesh(kind, ctx.mats);
    mesh.position.copy(spawnPos);
    ctx.scene.add(mesh);

    const throwSpeed = 19.5;
    const defaultFuse = kind === 'frag' ? 2.15 : kind === 'flash' ? 1.35 : 1.25;
    ctx.activeGrenades.push({
      owner: 'player',
      kind,
      mesh,
      x: spawnPos.x,
      y: spawnPos.y,
      z: spawnPos.z,
      vx: camDir.x * throwSpeed + ctx.playerVel.x * 0.35,
      vy: camDir.y * throwSpeed + 4.3,
      vz: camDir.z * throwSpeed + ctx.playerVel.z * 0.35,
      fuseTimer: customFuseSec !== undefined ? Math.max(0.08, customFuseSec) : defaultFuse,
      bounces: 0,
    });
    hudBridge.pushHudSnapshot(ctx);
  }

  public detonateGrenade(
    ctx: EngineContext,
    hudBridge: HudBridge,
    missionController: MissionController,
    onPlayerDamage: PlayerDamageCallback,
    g: ActiveGrenade,
  ): void {
    const rx = Math.cos(ctx.playerYaw);
    const rz = -Math.sin(ctx.playerYaw);
    const spatial = {
      x: g.x,
      y: g.y,
      z: g.z,
      lx: ctx.playerPos.x,
      ly: ctx.playerPos.y + 1.5,
      lz: ctx.playerPos.z,
      rx,
      rz,
    };
    const blastPerkScale = ctx.perks.includes('blast_shield') ? 0.55 : 1.0;

    if (g.kind === 'frag') {
      ctx.vfx.spawnExplosion(g.x, g.y, g.z);
      ctx.audio.playExplosion(spatial);
      hudBridge.pushAudioSubtitle(ctx, {
        key: 'frag_blast',
        label: 'FRAG DETONATION',
        srcX: g.x,
        srcZ: g.z,
        tone: 'danger',
        durationSec: 2.4,
      });
      const distPlayer = Math.hypot(ctx.playerPos.x - g.x, ctx.playerPos.z - g.z);
      ctx.cameraTrauma = Math.min(
        1,
        ctx.cameraTrauma + Math.max(0.18, 0.72 * (1 - distPlayer / 24)),
      );
      if (distPlayer < 13) {
        const proximity = 1 - distPlayer / 13;
        ctx.fovKickVel += proximity * 46;
        ctx.suppressionFlash = Math.min(1, ctx.suppressionFlash + proximity * 0.55);
      }

      const blastRadius = 8.8;
      // Blast damage vs destructibles
      for (const d of ctx.level.destructibles) {
        if (d.destroyed) continue;
        const dd = Math.hypot(d.x - g.x, d.z - g.z);
        const dDmg = computeBlastFalloffDamage(dd, blastRadius, 140, true);
        if (dDmg > 0) {
          this.damageDestructible(ctx, hudBridge, missionController, onPlayerDamage, d.id, dDmg, {
            x: d.x - g.x,
            y: 0.25,
            z: d.z - g.z,
          });
        }
      }

      // Blast damage vs enemies (respecting solid cover LOS)
      let killedAny = false;
      for (const e of ctx.ai.enemies) {
        if (e.state === 'dead') continue;
        const de = Math.hypot(e.x - g.x, e.z - g.z);
        if (de < blastRadius) {
          const los = hasLineOfSight(
            g.x,
            g.y + 0.32,
            g.z,
            e.x,
            e.y + 1.0,
            e.z,
            ctx.level.colliders,
          );
          const dmg = computeBlastFalloffDamage(de, blastRadius, 165, los, 0.25);
          if (dmg > 4) {
            const killed = ctx.ai.damageEnemy(e, dmg, Math.round(dmg * 0.55), g.x, g.z, {
              dirX: e.x - g.x,
              dirY: 0.48,
              dirZ: e.z - g.z,
              strength: Math.max(6.8, (1 - de / blastRadius) * 14.5),
              hitZone: 'torso',
            });
            if (killed) {
              killedAny = true;
              ctx.kills++;
              if (g.owner === 'player') {
                hudBridge.recordPlayerKillCallout(ctx, false);
              }
              hudBridge.pushKillFeedEntry(
                ctx,
                `M67 Frag → ${getEnemyArchetypeDisplayName(e.archetype)}`,
                false,
              );
              missionController.onEnemyKilled(ctx, hudBridge, e, false);
            }
          }
        }
      }
      if (killedAny) {
        ctx.simHitstop = Math.max(ctx.simHitstop, 0.036);
        hudBridge.registerPlayerHit(ctx, 'kill');
      }

      if (distPlayer < blastRadius) {
        const losP = hasLineOfSight(
          g.x,
          g.y + 0.32,
          g.z,
          ctx.playerPos.x,
          ctx.playerPos.y + 1.0,
          ctx.playerPos.z,
          ctx.level.colliders,
        );
        const dmgP = computeBlastFalloffDamage(distPlayer, blastRadius, 72, losP, 0.22) * blastPerkScale;
        if (dmgP > 2) {
          onPlayerDamage(dmgP, g.x, g.z);
        }
      }
    } else if (g.kind === 'flash') {
      // M84 Flashbang: bursts blinding light, rings ears, and stuns nearby AI
      ctx.vfx.spawnFlashbangBurst(g.x, g.y, g.z);
      const distP = Math.hypot(
        ctx.playerPos.x - g.x,
        ctx.playerPos.y + 1.4 - g.y,
        ctx.playerPos.z - g.z,
      );
      const losP = hasLineOfSight(
        g.x,
        g.y + 0.25,
        g.z,
        ctx.playerPos.x,
        ctx.playerPos.y + 1.48,
        ctx.playerPos.z,
        ctx.level.colliders,
      );
      _aimEuler.set(ctx.aimPitch, ctx.aimYaw, 0, 'YXZ');
      _aimQuat.setFromEuler(_aimEuler);
      const lookFwd = _v3B.set(0, 0, -1).applyQuaternion(_aimQuat).normalize();
      const toFlashX = g.x - ctx.camera.position.x;
      const toFlashY = g.y - ctx.camera.position.y;
      const toFlashZ = g.z - ctx.camera.position.z;
      const toLen = Math.max(0.01, Math.hypot(toFlashX, toFlashY, toFlashZ));
      const lookDot =
        (lookFwd.x * toFlashX + lookFwd.y * toFlashY + lookFwd.z * toFlashZ) / toLen;

      const blind = computeFlashbangIntensity({
        distanceM: distP,
        hasLineOfSight: losP,
        lookDot,
        blastShieldActive: ctx.perks.includes('blast_shield'),
      });
      if (blind > 0.05) {
        ctx.flashBlindAlpha = Math.max(ctx.flashBlindAlpha, blind);
        ctx.suppressionFlash = Math.max(ctx.suppressionFlash, blind * 0.7);
        ctx.cameraTrauma = Math.min(1, ctx.cameraTrauma + blind * 0.32);
      }
      ctx.audio.playFlashbang(spatial, blind);
      hudBridge.pushAudioSubtitle(ctx, {
        key: 'flash_blast',
        label: 'FLASHBANG DETONATION',
        srcX: g.x,
        srcZ: g.z,
        tone: 'warning',
        durationSec: 2.4,
      });
      const stunnedCount = ctx.ai.stunNearbyEnemies(g.x, g.y, g.z, 13.5);
      if (g.owner === 'player' && stunnedCount > 0) {
        ctx.combatCallout = { label: `FLASH STUN ×${stunnedCount}`, tone: 'cyan' };
        ctx.combatCalloutTimer = 1.25;
        hudBridge.registerPlayerHit(ctx, 'armor');
      }
    } else {
      // M18 Smoke Grenade deploys LOS-blocking cloud volume
      ctx.audio.playSmokeHiss(spatial);
      hudBridge.pushAudioSubtitle(ctx, {
        key: 'smoke_deploy',
        label: 'SMOKE SCREEN DEPLOYED',
        srcX: g.x,
        srcZ: g.z,
        tone: 'info',
        durationSec: 2.0,
      });
      ctx.smokeVolumes.push({
        id: ++ctx.smokeSeq,
        x: g.x,
        y: g.y + 1.35,
        z: g.z,
        radius: 5.2,
        remainingTime: 11.5,
      });
      for (let k = 0; k < 6; k++) {
        ctx.vfx.spawnSmokeCloudPuff(g.x, g.y, g.z, 3.2);
      }
    }
  }

  public updateGrenadesAndSmoke(
    ctx: EngineContext,
    hudBridge: HudBridge,
    missionController: MissionController,
    onPlayerDamage: PlayerDamageCallback,
    dt: number,
  ): void {
    const rx = Math.cos(ctx.playerYaw);
    const rz = -Math.sin(ctx.playerYaw);

    for (let i = ctx.activeGrenades.length - 1; i >= 0; i--) {
      const g = ctx.activeGrenades[i];
      g.fuseTimer -= dt;
      g.vy -= 17.5 * dt;

      const stepX = g.vx * dt;
      const stepY = g.vy * dt;
      const stepZ = g.vz * dt;
      const stepLen = Math.hypot(stepX, stepY, stepZ);

      if (stepLen > 1e-5) {
        const inv = 1 / stepLen;
        const hit = raycastBoxes(
          g.x,
          g.y,
          g.z,
          stepX * inv,
          stepY * inv,
          stepZ * inv,
          stepLen + 0.07,
          ctx.level.colliders,
        );
        if (hit) {
          g.x = hit.pointX + hit.normalX * 0.07;
          g.y = hit.pointY + hit.normalY * 0.07;
          g.z = hit.pointZ + hit.normalZ * 0.07;
          const vDotN = g.vx * hit.normalX + g.vy * hit.normalY + g.vz * hit.normalZ;
          if (vDotN < 0) {
            g.vx -= 1.44 * vDotN * hit.normalX;
            g.vy -= 1.44 * vDotN * hit.normalY;
            g.vz -= 1.44 * vDotN * hit.normalZ;
            g.vx *= 0.76;
            g.vy *= 0.72;
            g.vz *= 0.76;
          }
          if (Math.abs(vDotN) > 1.8 && g.bounces < 4) {
            g.bounces++;
            ctx.audio.playGrenadeBounce({
              x: g.x,
              z: g.z,
              lx: ctx.playerPos.x,
              lz: ctx.playerPos.z,
              rx,
              rz,
            });
          }
        } else {
          g.x += stepX;
          g.y += stepY;
          g.z += stepZ;
        }
      }

      const groundSupport = resolveGroundSupportY(
        g.x,
        g.y + 0.25,
        g.z,
        0.12,
        ctx.level.colliders,
        0,
      ).groundY;
      const minFloorY = groundSupport + 0.07;
      if (g.y < minFloorY) {
        g.y = minFloorY;
        if (Math.abs(g.vy) > 1.6 && g.bounces < 4) {
          g.bounces++;
          ctx.audio.playGrenadeBounce({
            x: g.x,
            z: g.z,
            lx: ctx.playerPos.x,
            lz: ctx.playerPos.z,
            rx,
            rz,
          });
        }
        g.vy = -g.vy * 0.42;
        g.vx *= 0.74;
        g.vz *= 0.74;
        if (Math.abs(g.vy) < 0.35) g.vy = 0;
      }

      g.mesh.position.set(g.x, g.y, g.z);
      const rollSpd = Math.hypot(g.vx, g.vz) * 2.2;
      g.mesh.rotation.x += rollSpd * dt;
      g.mesh.rotation.z += rollSpd * 0.6 * dt;

      if (g.kind === 'frag' && (g.y > 0.14 || Math.hypot(g.vx, g.vz) > 1.2)) {
        ctx.vfx.spawnFragTrail(g.x, g.y, g.z);
      }

      if (g.fuseTimer <= 0) {
        this.detonateGrenade(ctx, hudBridge, missionController, onPlayerDamage, g);
        g.mesh.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.geometry) m.geometry.dispose();
        });
        ctx.scene.remove(g.mesh);
        ctx.activeGrenades.splice(i, 1);
      }
    }

    // Active Tactical Smoke Clouds
    if (ctx.smokeVolumes.length > 0) {
      ctx.smokeEmitAccum += dt;
      const shouldEmit = ctx.smokeEmitAccum >= 0.22;
      if (shouldEmit) ctx.smokeEmitAccum = 0;

      for (let i = ctx.smokeVolumes.length - 1; i >= 0; i--) {
        const sv = ctx.smokeVolumes[i];
        sv.remainingTime -= dt;
        if (sv.remainingTime <= 0) {
          ctx.smokeVolumes.splice(i, 1);
          continue;
        }
        if (shouldEmit && sv.remainingTime > 1.3) {
          ctx.vfx.spawnSmokeCloudPuff(sv.x, Math.max(0, sv.y - 1.35), sv.z, sv.radius * 0.56);
        }
      }
    }
  }

  public damageDestructible(
    ctx: EngineContext,
    hudBridge: HudBridge,
    missionController: MissionController,
    onPlayerDamage: PlayerDamageCallback,
    destructibleId: string | undefined,
    amount: number,
    impactDir?: { x: number; y: number; z: number },
  ): void {
    if (!destructibleId) return;
    const prop = ctx.level.destructibles.find((d) => d.id === destructibleId);
    if (!prop || prop.destroyed) return;
    prop.hp -= amount;
    if (prop.hp > 0) return;

    prop.destroyed = true;
    prop.mesh.visible = false;
    ctx.radarObstaclesDirty = true;
    const col = ctx.level.colliders.find((c) => c.id === prop.colliderId);
    if (col) {
      col.blocksBullets = false;
      col.blocksMovement = false;
    }

    if (prop.kind === 'drum') {
      const blastPerkScale = ctx.perks.includes('blast_shield') ? 0.55 : 1.0;
      ctx.vfx.spawnExplosion(prop.x, prop.y, prop.z, true);
      ctx.vfx.spawnDrumBlastDebris(prop.x, prop.y, prop.z);
      ctx.audio.playExplosion({
        x: prop.x,
        z: prop.z,
        lx: ctx.playerPos.x,
        lz: ctx.playerPos.z,
        rx: Math.cos(ctx.playerYaw),
        rz: -Math.sin(ctx.playerYaw),
      });
      hudBridge.pushAudioSubtitle(ctx, {
        key: 'drum_blast',
        label: 'FUEL DRUM EXPLOSION',
        srcX: prop.x,
        srcZ: prop.z,
        tone: 'danger',
        durationSec: 2.4,
      });
      ctx.cameraTrauma = Math.min(1, ctx.cameraTrauma + 0.55);
      const dBlastP = Math.hypot(ctx.playerPos.x - prop.x, ctx.playerPos.z - prop.z);
      if (dBlastP < 12) {
        const proximity = 1 - dBlastP / 12;
        ctx.fovKickVel += proximity * 40;
        ctx.suppressionFlash = Math.min(1, ctx.suppressionFlash + proximity * 0.45);
      }

      // Blast damage to nearby enemies, chain-reacting destructibles, and player
      const blastRadius = 7.5;
      for (const other of ctx.level.destructibles) {
        if (other.destroyed || other.id === prop.id) continue;
        const dd = Math.hypot(other.x - prop.x, other.z - prop.z);
        const chainDmg = computeBlastFalloffDamage(dd, blastRadius, 120, true);
        if (chainDmg > 0) {
          this.damageDestructible(
            ctx,
            hudBridge,
            missionController,
            onPlayerDamage,
            other.id,
            chainDmg,
            { x: other.x - prop.x, y: 0.25, z: other.z - prop.z },
          );
        }
      }

      let drumKilledAny = false;
      for (const e of ctx.ai.enemies) {
        if (e.state === 'dead') continue;
        const d = Math.hypot(e.x - prop.x, e.z - prop.z);
        if (d < blastRadius) {
          const los = hasLineOfSight(
            prop.x,
            prop.y + 0.6,
            prop.z,
            e.x,
            e.y + 1.0,
            e.z,
            ctx.level.colliders,
          );
          const blastDmg = computeBlastFalloffDamage(d, blastRadius, 145, los, 0.3);
          if (blastDmg > 0) {
            const killed = ctx.ai.damageEnemy(e, blastDmg, 40, prop.x, prop.z, {
              dirX: e.x - prop.x,
              dirY: 0.42,
              dirZ: e.z - prop.z,
              strength: Math.max(6.2, (1 - d / blastRadius) * 13.5),
              hitZone: 'torso',
            });
            if (killed) {
              drumKilledAny = true;
              ctx.kills++;
              hudBridge.recordPlayerKillCallout(ctx, false);
              hudBridge.pushKillFeedEntry(
                ctx,
                `Fuel Drum Blast → ${getEnemyArchetypeDisplayName(e.archetype)}`,
                false,
              );
              missionController.onEnemyKilled(ctx, hudBridge, e, false);
            }
          }
        }
      }
      if (drumKilledAny) {
        ctx.simHitstop = Math.max(ctx.simHitstop, 0.036);
        hudBridge.registerPlayerHit(ctx, 'kill');
      }

      const dPlayer = Math.hypot(ctx.playerPos.x - prop.x, ctx.playerPos.z - prop.z);
      if (dPlayer < blastRadius) {
        const losP = hasLineOfSight(
          prop.x,
          prop.y + 0.6,
          prop.z,
          ctx.playerPos.x,
          ctx.playerPos.y + 1.0,
          ctx.playerPos.z,
          ctx.level.colliders,
        );
        const pDmg = computeBlastFalloffDamage(dPlayer, blastRadius, 55, losP, 0.25) * blastPerkScale;
        if (pDmg > 0) {
          onPlayerDamage(pDmg, prop.x, prop.z);
        }
      }
    } else if (prop.kind === 'glass') {
      ctx.audio.playImpact('glass');
      const gx = impactDir?.x ?? 1;
      const gz = impactDir?.z ?? 0;
      ctx.vfx.spawnImpact(prop.x, prop.y, prop.z, gx, 0, gz, 'glass', false);
      ctx.vfx.spawnGlassBreakDebris(prop.x, prop.y, prop.z, gx, gz);
    } else {
      ctx.audio.playImpact('wood');
      ctx.vfx.spawnImpact(prop.x, prop.y + 0.6, prop.z, 0, 1, 0, 'wood', false);
      ctx.vfx.spawnCrateBreakDebris(
        prop.x,
        prop.y + 0.55,
        prop.z,
        impactDir?.x ?? 0,
        impactDir?.z ?? 0,
      );
    }
  }
}
