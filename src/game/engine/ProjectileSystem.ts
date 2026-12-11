import type { HitZone, WeaponId } from '../types';
import { WEAPON_SPECS, computeDamageWithFalloffAndArmor } from '../weapons';
import {
  canPenetrateMaterial,
  computeEnemyWeaponDamage,
  computeRicochetVector,
  distancePointToSegment,
  raycastBoxes,
  raycastCapsule,
  raycastSphere,
  resolveBloodSplatterProjection,
  stepBallisticSegment,
  type EnemyHitCapsule,
} from '../physics';
import {
  evaluateShieldFrontalBlock,
  getEffectiveDamageMultiplier,
  getEnemyArchetypeDisplayName,
} from '../holdoutDirector';
import type { EnemyUnit } from '../ai';
import { extractRigHitCapsules } from '../models';
import { computeTerrainSurfaceAt } from '../levelLayout';
import type { EngineContext } from './EngineContext';
import type { HudBridge } from './HudBridge';
import type { MissionController } from './MissionController';
import type { OrdnanceSystem, PlayerDamageCallback } from './OrdnanceSystem';

const _hitCapsulesScratch: EnemyHitCapsule[] = [];

export class ProjectileSystem {
  public updateProjectiles(
    ctx: EngineContext,
    hudBridge: HudBridge,
    missionController: MissionController,
    ordnance: OrdnanceSystem,
    onPlayerDamage: PlayerDamageCallback,
    dt: number,
  ): void {
    const rx = Math.cos(ctx.playerYaw);
    const rz = -Math.sin(ctx.playerYaw);
    const damageUpgradeMult = getEffectiveDamageMultiplier(ctx.upgrades);

    for (let i = ctx.projectiles.length - 1; i >= 0; i--) {
      const p = ctx.projectiles[i];
      const spec = WEAPON_SPECS[p.weaponId];
      const step = stepBallisticSegment(
        { x: p.x, y: p.y, z: p.z },
        { vx: p.vx, vy: p.vy, vz: p.vz },
        9.81,
        dt,
      );

      if (step.segLen < 1e-5) {
        ctx.projectiles.splice(i, 1);
        continue;
      }

      const tracerStartX = p.firstStep ? p.visualOriginX : p.x;
      const tracerStartY = p.firstStep ? p.visualOriginY : p.y;
      const tracerStartZ = p.firstStep ? p.visualOriginZ : p.z;
      p.firstStep = false;

      let worldHit = raycastBoxes(
        p.x,
        p.y,
        p.z,
        step.dirX,
        step.dirY,
        step.dirZ,
        step.segLen,
        ctx.level.colliders,
        p.ignoredColliderId,
      );

      // Penetrate thin glass panels & wood cover crates with high-penetration rifles/snipers
      if (worldHit) {
        const penPower = p.penetrationPowerOverride ?? spec.penetrationPower;
        const baseDmg = p.damageOverride ?? spec.damage;
        const pen = canPenetrateMaterial(
          worldHit.collider.material,
          penPower,
          worldHit.collider.isThinPenetrable,
        );
        if (pen.penetrates && p.penetrationScale > 0.35) {
          ordnance.damageDestructible(
            ctx,
            hudBridge,
            missionController,
            onPlayerDamage,
            worldHit.collider.destructibleId,
            baseDmg * 0.72,
            { x: step.dirX, y: step.dirY, z: step.dirZ },
          );
          ctx.vfx.spawnImpact(
            worldHit.pointX,
            worldHit.pointY,
            worldHit.pointZ,
            worldHit.normalX,
            worldHit.normalY,
            worldHit.normalZ,
            worldHit.collider.material,
            false,
          );
          p.penetrationScale *= pen.damageScale;
          p.ignoredColliderId = worldHit.collider.id;
          worldHit = raycastBoxes(
            p.x,
            p.y,
            p.z,
            step.dirX,
            step.dirY,
            step.dirZ,
            step.segLen,
            ctx.level.colliders,
            p.ignoredColliderId,
          );
        }
      }

      const maxStepDist = worldHit ? worldHit.distance : step.segLen;

      if (p.owner === 'player') {
        let closestEnemy: EnemyUnit | null = null;
        let closestDist = maxStepDist;
        let closestZone: HitZone = 'torso';

        for (let ei = 0; ei < ctx.ai.enemies.length; ei++) {
          const e = ctx.ai.enemies[ei];
          if (e.state === 'dead') continue;

          // Cheap broadphase sphere cull before sampling live skeleton bone transforms
          const broadCy = e.archetype === 'drone' ? e.y + 0.36 : e.y + 0.95;
          const broadR = e.archetype === 'drone' ? 0.68 : 1.48;
          if (
            raycastSphere(
              p.x,
              p.y,
              p.z,
              step.dirX,
              step.dirY,
              step.dirZ,
              e.x,
              broadCy,
              e.z,
              broadR,
              closestDist,
            ) === null
          ) {
            continue;
          }

          const capsules = extractRigHitCapsules(
            e.rig,
            {
              x: e.x,
              y: e.y,
              z: e.z,
              yaw: e.yaw,
              archetype: e.archetype,
              isCrouching: e.isCrouching,
            },
            _hitCapsulesScratch,
          );
          for (let ci = 0; ci < capsules.length; ci++) {
            const cap = capsules[ci];
            const hitDist = raycastCapsule(
              p.x,
              p.y,
              p.z,
              step.dirX,
              step.dirY,
              step.dirZ,
              cap.ax,
              cap.ay,
              cap.az,
              cap.bx,
              cap.by,
              cap.bz,
              cap.radius,
              closestDist,
            );
            if (hitDist !== null && hitDist < closestDist) {
              closestDist = hitDist;
              closestEnemy = e;
              closestZone = cap.zone;
            }
          }
        }

        if (closestEnemy) {
          const hitX = p.x + step.dirX * closestDist;
          const hitY = p.y + step.dirY * closestDist;
          const hitZ = p.z + step.dirZ * closestDist;
          ctx.vfx.spawnTracerSegment(tracerStartX, tracerStartY, tracerStartZ, hitX, hitY, hitZ);

          // Riot Shield frontal ballistic deflection
          const effArmorPen = p.armorPenOverride ?? spec.armorPenetration;
          const effBaseDmg = p.damageOverride ?? spec.damage;
          let shieldScale = 1.0;
          if (closestEnemy.archetype === 'shield') {
            const shieldCheck = evaluateShieldFrontalBlock({
              projectileDirX: step.dirX,
              projectileDirZ: step.dirZ,
              shieldYaw: closestEnemy.yaw,
              hitY,
              enemyY: closestEnemy.y,
              armorPenetration: effArmorPen,
            });
            if (shieldCheck.blocked) {
              ctx.vfx.spawnImpact(
                hitX,
                hitY,
                hitZ,
                -step.dirX,
                -step.dirY,
                -step.dirZ,
                'metal',
                true,
              );
              ctx.audio.playRicochet({
                x: hitX,
                y: hitY,
                z: hitZ,
                lx: ctx.playerPos.x,
                ly: ctx.playerPos.y + 1.5,
                lz: ctx.playerPos.z,
                rx,
                rz,
              });
              hudBridge.registerPlayerHit(ctx, 'armor', p.shotBatch);
              ctx.projectiles.splice(i, 1);
              continue;
            }
            shieldScale = shieldCheck.pierceFactor;
          }

          const totalDist = p.traveled + closestDist;
          const dmg = computeDamageWithFalloffAndArmor({
            baseDamage: effBaseDmg * damageUpgradeMult * shieldScale,
            headshotMultiplier: spec.headshotMultiplier,
            limbMultiplier: spec.limbMultiplier,
            armorPenetration: effArmorPen,
            zone: closestZone,
            distance: totalDist,
            falloffStart: p.falloffStartOverride ?? spec.falloffStart,
            maxRange: p.maxRange,
            falloffMinFactor: p.falloffMinOverride ?? spec.falloffMinFactor,
            targetArmor: closestEnemy.armor,
            penetrationScale: p.penetrationScale,
          });

          const wasArmored = closestEnemy.armor > 0;
          const ragdollStrength =
            p.weaponId === 'shotgun'
              ? 8.5
              : p.weaponId === 'sniper'
                ? 9.8
                : p.weaponId === 'ar'
                  ? 5.8
                  : 4.5;
          const killed = ctx.ai.damageEnemy(
            closestEnemy,
            dmg.healthDamage,
            dmg.armorDamage,
            ctx.playerPos.x,
            ctx.playerPos.z,
            {
              dirX: step.dirX,
              dirY: step.dirY,
              dirZ: step.dirZ,
              strength: ragdollStrength,
              hitZone: closestZone,
            },
          );
          const brokeArmor = wasArmored && closestEnemy.armor <= 0;

          const impactMat =
            closestEnemy.archetype === 'drone' || (wasArmored && closestZone !== 'head')
              ? 'armor'
              : 'flesh';
          ctx.vfx.spawnImpact(
            hitX,
            hitY,
            hitZ,
            -step.dirX,
            -step.dirY,
            -step.dirZ,
            impactMat,
            false,
            ctx.settings.bloodIntensity ?? 1,
          );
          if (impactMat === 'flesh') {
            const bloodScale = ctx.settings.bloodIntensity ?? 1;
            const splatter = resolveBloodSplatterProjection(
              hitX,
              hitY,
              hitZ,
              step.dirX,
              step.dirY,
              step.dirZ,
              ctx.level.colliders,
              bloodScale,
            );
            if (splatter) {
              ctx.vfx.spawnBloodSplatterDecal(
                splatter.x,
                splatter.y,
                splatter.z,
                splatter.nx,
                splatter.ny,
                splatter.nz,
                splatter.scale,
                bloodScale,
              );
            }
          }

          if (killed) {
            ctx.kills++;
            if (closestZone === 'head') {
              ctx.headshots++;
              ctx.audio.playHeadshotCrunch();
              ctx.simHitstop = 0.048;
              if (p.weaponId === 'sniper') {
                ctx.slowMoTimer = Math.max(ctx.slowMoTimer, 0.38);
                ctx.slowMoScale = 0.35;
              }
            } else {
              ctx.simHitstop = 0.032;
            }
            hudBridge.recordPlayerKillCallout(ctx, closestZone === 'head');
            const label = getEnemyArchetypeDisplayName(closestEnemy.archetype);
            hudBridge.pushKillFeedEntry(ctx, `${spec.name} → ${label}`, closestZone === 'head');
            missionController.onEnemyKilled(ctx, hudBridge, closestEnemy, closestZone === 'head');
            hudBridge.registerPlayerHit(ctx, 'kill', p.shotBatch);
          } else if (closestZone === 'head') {
            hudBridge.registerPlayerHit(ctx, 'head', p.shotBatch);
          } else if (brokeArmor) {
            ctx.combatCallout = { label: 'ARMOR SHATTERED', tone: 'cyan' };
            ctx.combatCalloutTimer = 1.15;
            hudBridge.registerPlayerHit(ctx, 'armor_break', p.shotBatch);
          } else if (closestEnemy.armor > 0 && dmg.armorDamage > 0) {
            hudBridge.registerPlayerHit(ctx, 'armor', p.shotBatch);
          } else {
            hudBridge.registerPlayerHit(ctx, 'body', p.shotBatch);
          }

          ctx.projectiles.splice(i, 1);
          continue;
        }
      } else if (ctx.health > 0) {
        // Enemy projectile vs Player capsule (accounts for lateral Q/E lean offset)
        const leanShiftX = rx * ctx.leanActualOffset * 0.65;
        const leanShiftZ = rz * ctx.leanActualOffset * 0.65;
        const pHit = raycastSphere(
          p.x,
          p.y,
          p.z,
          step.dirX,
          step.dirY,
          step.dirZ,
          ctx.playerPos.x + leanShiftX,
          ctx.playerPos.y + (ctx.isProne ? 0.34 : ctx.isCrouching ? 0.75 : 1.15),
          ctx.playerPos.z + leanShiftZ,
          ctx.isProne ? 0.32 : 0.4,
          maxStepDist,
        );
        if (pHit !== null) {
          const hitX = p.x + step.dirX * pHit;
          const hitY = p.y + step.dirY * pHit;
          const hitZ = p.z + step.dirZ * pHit;
          ctx.vfx.spawnTracerSegment(tracerStartX, tracerStartY, tracerStartZ, hitX, hitY, hitZ);
          const dmg = computeEnemyWeaponDamage(p.weaponId, p.traveled + pHit);
          onPlayerDamage(dmg, p.visualOriginX, p.visualOriginZ);
          ctx.projectiles.splice(i, 1);
          continue;
        }

        const nearDist = distancePointToSegment(
          ctx.camera.position.x,
          ctx.camera.position.y,
          ctx.camera.position.z,
          tracerStartX,
          tracerStartY,
          tracerStartZ,
          step.nextX,
          step.nextY,
          step.nextZ,
        );
        if (nearDist < 2.6) {
          ctx.suppressionFlash = Math.min(1, ctx.suppressionFlash + 0.55);
          ctx.cameraTrauma = Math.min(1, ctx.cameraTrauma + 0.08);
          if (ctx.nearMissAudioCooldown <= 0) {
            ctx.nearMissAudioCooldown = 0.22;
            ctx.audio.playSupersonicCrack({
              x: step.nextX,
              y: step.nextY,
              z: step.nextZ,
              lx: ctx.camera.position.x,
              ly: ctx.camera.position.y,
              lz: ctx.camera.position.z,
              rx,
              rz,
            });
            hudBridge.pushAudioSubtitle(ctx, {
              key: 'near_miss',
              label: 'SUPERSONIC SNAP',
              srcX: p.visualOriginX,
              srcZ: p.visualOriginZ,
              tone: 'warning',
              durationSec: 1.4,
            });
          }
        }
      }

      if (worldHit) {
        ctx.vfx.spawnTracerSegment(
          tracerStartX,
          tracerStartY,
          tracerStartZ,
          worldHit.pointX,
          worldHit.pointY,
          worldHit.pointZ,
        );
        ctx.vfx.spawnImpact(
          worldHit.pointX,
          worldHit.pointY,
          worldHit.pointZ,
          worldHit.normalX,
          worldHit.normalY,
          worldHit.normalZ,
          worldHit.collider.material,
          p.owner === 'player',
        );
        if (p.owner === 'player') {
          ctx.audio.playImpact(worldHit.collider.material, {
            x: worldHit.pointX,
            y: worldHit.pointY,
            z: worldHit.pointZ,
            lx: ctx.playerPos.x,
            ly: ctx.playerPos.y + 1.5,
            lz: ctx.playerPos.z,
            rx,
            rz,
          });
          if (worldHit.collider.destructibleId) {
            ordnance.damageDestructible(
              ctx,
              hudBridge,
              missionController,
              onPlayerDamage,
              worldHit.collider.destructibleId,
              (p.damageOverride ?? spec.damage) * damageUpgradeMult,
              { x: step.dirX, y: step.dirY, z: step.dirZ },
            );
            hudBridge.registerPlayerHit(ctx, 'body');
          }
          if (worldHit.collider.doorId) {
            const door = ctx.level.doors.find((d) => d.id === worldHit!.collider.doorId);
            if (door && !door.isOpen) {
              door.isOpen = true;
              ctx.radarObstaclesDirty = true;
              ctx.audio.playDoorToggle(true);
            }
          }
        }

        const ricochet =
          (p.ricochetCount ?? 0) === 0
            ? computeRicochetVector(
                step.dirX,
                step.dirY,
                step.dirZ,
                worldHit.normalX,
                worldHit.normalY,
                worldHit.normalZ,
                worldHit.collider.material,
              )
            : null;
        if (ricochet && p.penetrationScale >= 0.75 && !worldHit.collider.destructibleId) {
          const speed = Math.hypot(p.vx, p.vy, p.vz) * 0.68;
          p.x = worldHit.pointX + worldHit.normalX * 0.04;
          p.y = worldHit.pointY + worldHit.normalY * 0.04;
          p.z = worldHit.pointZ + worldHit.normalZ * 0.04;
          p.vx = ricochet.rx * speed;
          p.vy = ricochet.ry * speed;
          p.vz = ricochet.rz * speed;
          p.ricochetCount = 1;
          p.penetrationScale *= 0.55;
          p.ignoredColliderId = worldHit.collider.id;
          ctx.audio.playRicochet({
            x: worldHit.pointX,
            y: worldHit.pointY,
            z: worldHit.pointZ,
            lx: ctx.playerPos.x,
            ly: ctx.playerPos.y + 1.5,
            lz: ctx.playerPos.z,
            rx,
            rz,
          });
          continue;
        }

        ctx.projectiles.splice(i, 1);
        continue;
      }

      // Compound pad / outer terrain ridge hit check (Karachi uses flat ±108m asphalt ground slab)
      const terrain =
        ctx.mapId === 'karachi_old_city'
          ? { heightY: -0.02, nx: 0, ny: 1, nz: 0, material: 'concrete' as const }
          : computeTerrainSurfaceAt(step.nextX, step.nextZ);
      if (step.nextY <= terrain.heightY) {
        ctx.vfx.spawnTracerSegment(
          tracerStartX,
          tracerStartY,
          tracerStartZ,
          step.nextX,
          terrain.heightY,
          step.nextZ,
        );
        ctx.vfx.spawnImpact(
          step.nextX,
          terrain.heightY,
          step.nextZ,
          terrain.nx,
          terrain.ny,
          terrain.nz,
          terrain.material,
          p.owner === 'player',
        );
        ctx.projectiles.splice(i, 1);
        continue;
      }

      ctx.vfx.spawnTracerSegment(
        tracerStartX,
        tracerStartY,
        tracerStartZ,
        step.nextX,
        step.nextY,
        step.nextZ,
      );
      p.x = step.nextX;
      p.y = step.nextY;
      p.z = step.nextZ;
      p.vx = step.nextVx;
      p.vy = step.nextVy;
      p.vz = step.nextVz;
      p.traveled += step.segLen;

      if (p.traveled >= p.maxRange) {
        ctx.projectiles.splice(i, 1);
      }
    }
  }
}
