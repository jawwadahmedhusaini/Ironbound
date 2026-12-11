import * as THREE from 'three';
import type {
  ColliderBox,
  CoverNode,
  EnemyAIState,
  EnemyArchetype,
  HitZone,
  SmokeVolume,
  WeaponId,
} from './types';
import type { MaterialLibrary } from './textures';
import type { PbrAssetLibrary } from './assetLoader';
import { WEAPON_SPECS } from './weapons';
import {
  findBestCoverPoint,
  hasLineOfSight,
  resolveCapsuleXZ,
  resolveGroundSupportY,
} from './physics';
import { computeTerrainHeight } from './levelLayout';
import {
  NavGrid,
  type NavQueryOptions,
  type NavWaypoint,
} from './navGrid';
import {
  animateHumanoidRig,
  applyRagdollToRig,
  attachSoldierToRig,
  createHumanoidRig,
  createWeaponModel,
  extractRigRagdollPose,
  triggerRigDirectionalFlinch,
  type HumanoidRig,
} from './models';
import { MixerScheduler } from './characterAnimator';
import {
  createRagdollFromPose,
  stepRagdoll,
  type RagdollBody,
} from './ragdoll';

export type SquadRole =
  | 'suppress'
  | 'flank_left'
  | 'flank_right'
  | 'breach'
  | 'hold_elevated';

export interface EnemyUnit {
  id: string;
  archetype: EnemyArchetype;
  weaponId: WeaponId;
  stageGroup: number; // 1 = outer yard, 2 = bunker defense, 3 = heavy evac squad
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  state: EnemyAIState;
  stateTimer: number;
  mag: number;
  reloadTimer: number;
  fireCooldown: number;
  burstRemaining: number;
  telegraphTimer: number;
  hitFlashTimer: number;
  alerted: boolean;
  isCrouching: boolean;
  squadRole: SquadRole;
  lastKnownPlayerX: number;
  lastKnownPlayerY: number;
  lastKnownPlayerZ: number;
  patrolPoints: { x: number; z: number }[];
  patrolIndex: number;
  coverNode: CoverNode | null;
  flankSide: number;
  navPath: NavWaypoint[];
  navPathIndex: number;
  navRepathTimer: number;
  footstepDistAccum: number;
  commanderPhase: 1 | 2 | 3;
  commanderReinforced: boolean;
  deathDespawnTimer: number;
  outOfSightTimer: number;
  ragdoll: RagdollBody | null;
  rig: HumanoidRig;
}

export interface EnemyShotEvent {
  enemyId: string;
  weaponId: WeaponId;
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
}

export interface EnemyGrenadeEvent {
  enemyId: string;
  kind: 'frag' | 'flash';
  ox: number;
  oy: number;
  oz: number;
  tx: number;
  ty: number;
  tz: number;
}

export interface EnemyFootstepEvent {
  x: number;
  y: number;
  z: number;
  sprinting: boolean;
  heavy: boolean;
}

export interface CommanderPhaseEvent {
  phase: 2 | 3;
  x: number;
  y: number;
  z: number;
}

export interface EnemyBarkEvent {
  enemyId: string;
  archetype: EnemyArchetype;
  kind: 'contact' | 'flank' | 'reload' | 'grenade';
  x: number;
  y: number;
  z: number;
}

const ARCHETYPE_CFG: Record<
  EnemyArchetype,
  { hp: number; armor: number; weapon: WeaponId; moveSpeed: number; preferredRange: number; accuracySpread: number }
> = {
  rifleman: {
    hp: 95,
    armor: 25,
    weapon: 'ar',
    moveSpeed: 4.1,
    preferredRange: 19,
    accuracySpread: 0.055,
  },
  rusher: {
    hp: 80,
    armor: 15,
    weapon: 'smg',
    moveSpeed: 5.7,
    preferredRange: 8.5,
    accuracySpread: 0.072,
  },
  heavy: {
    hp: 210,
    armor: 95,
    weapon: 'shotgun',
    moveSpeed: 3.1,
    preferredRange: 12,
    accuracySpread: 0.068,
  },
  sniper: {
    hp: 85,
    armor: 15,
    weapon: 'sniper',
    moveSpeed: 3.6,
    preferredRange: 28,
    accuracySpread: 0.028,
  },
  shield: {
    hp: 150,
    armor: 80,
    weapon: 'smg',
    moveSpeed: 3.0,
    preferredRange: 9,
    accuracySpread: 0.068,
  },
  breacher: {
    hp: 115,
    armor: 35,
    weapon: 'shotgun',
    moveSpeed: 5.5,
    preferredRange: 7.5,
    accuracySpread: 0.072,
  },
  drone: {
    hp: 75,
    armor: 20,
    weapon: 'smg',
    moveSpeed: 5.8,
    preferredRange: 14,
    accuracySpread: 0.062,
  },
  commander: {
    hp: 460,
    armor: 220,
    weapon: 'ar',
    moveSpeed: 3.4,
    preferredRange: 15,
    accuracySpread: 0.048,
  },
};

export class TacticalAIManager {
  public enemies: EnemyUnit[] = [];
  private occupiedCover = new Set<string>();
  private scene: THREE.Scene;
  private mats: MaterialLibrary;
  private assets: PbrAssetLibrary | null = null;
  private idCounter = 0;
  private squadGrenadeCooldown = 6.0;
  private squadBarkCooldown = 1.4;
  private squadDirectorTimer = 0;
  private navGrid: NavGrid | null = null;
  private navGridCollidersRef: readonly ColliderBox[] | null = null;
  private terrainHeightFn: (x: number, z: number) => number = computeTerrainHeight;
  private mixerScheduler = new MixerScheduler();
  private mixerTargetsPool: { id: string; x: number; y: number; z: number }[] = [];

  constructor(scene: THREE.Scene, mats: MaterialLibrary) {
    this.scene = scene;
    this.mats = mats;
  }

  public setTerrainHeightFn(fn: (x: number, z: number) => number): void {
    this.terrainHeightFn = fn;
  }

  public setNavGrid(navGrid: NavGrid, collidersRef?: readonly ColliderBox[]): void {
    this.navGrid = navGrid;
    this.navGridCollidersRef = collidersRef ?? null;
  }

  private ensureNavGrid(colliders: readonly ColliderBox[]): NavGrid {
    if (!this.navGrid || this.navGridCollidersRef !== colliders) {
      this.navGrid = new NavGrid(colliders);
      this.navGridCollidersRef = colliders;
    }
    return this.navGrid;
  }

  public attachAssetLibrary(assets: PbrAssetLibrary): void {
    this.assets = assets;
    if (!assets.hasSoldier()) return;
    for (const e of this.enemies) {
      if (!e.rig.soldier) {
        this.upgradeRigWithSoldier(e);
      }
    }
  }

  private upgradeRigWithSoldier(unit: EnemyUnit): void {
    if (!this.assets || unit.archetype === 'drone') return;
    const soldier = this.assets.instantiateSoldier(unit.archetype);
    if (!soldier) return;
    const wm = createWeaponModel(unit.weaponId, this.mats, true);
    attachSoldierToRig(unit.rig, soldier, wm.group, wm.muzzleLocalPos, this.mats);
  }

  public spawnEnemy(params: {
    archetype: EnemyArchetype;
    stageGroup: number;
    x: number;
    y?: number;
    z: number;
    yaw?: number;
    patrolPoints?: { x: number; z: number }[];
    startAlerted?: boolean;
    lastKnownPlayer?: { x: number; y: number; z: number };
  }): EnemyUnit {
    const cfg = ARCHETYPE_CFG[params.archetype];
    const rig = createHumanoidRig(params.archetype, cfg.weapon, this.mats);
    const y = params.y ?? (params.archetype === 'drone' ? 2.65 : 0);
    rig.root.position.set(params.x, y, params.z);
    rig.root.rotation.y = params.yaw ?? 0;
    this.scene.add(rig.root);

    const isAggressiveFlanker =
      params.archetype === 'rusher' ||
      params.archetype === 'breacher' ||
      params.archetype === 'drone';

    const unit: EnemyUnit = {
      id: `enemy_${++this.idCounter}`,
      archetype: params.archetype,
      weaponId: cfg.weapon,
      stageGroup: params.stageGroup,
      x: params.x,
      y,
      z: params.z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: params.yaw ?? 0,
      hp: cfg.hp,
      maxHp: cfg.hp,
      armor: cfg.armor,
      maxArmor: cfg.armor,
      state: params.startAlerted
        ? isAggressiveFlanker
          ? 'flank'
          : 'search'
        : 'patrol',
      stateTimer: params.startAlerted ? 4.5 : 1.5,
      mag: WEAPON_SPECS[cfg.weapon].magSize,
      reloadTimer: 0,
      fireCooldown: 0.45,
      burstRemaining: 0,
      telegraphTimer: 0,
      hitFlashTimer: 0,
      alerted: Boolean(params.startAlerted),
      isCrouching: false,
      squadRole:
        params.archetype === 'sniper'
          ? 'hold_elevated'
          : isAggressiveFlanker
            ? Math.random() > 0.5
              ? 'flank_left'
              : 'flank_right'
            : 'suppress',
      lastKnownPlayerX: params.lastKnownPlayer?.x ?? params.x,
      lastKnownPlayerY: params.lastKnownPlayer?.y ?? y + 1.5,
      lastKnownPlayerZ: params.lastKnownPlayer?.z ?? params.z,
      patrolPoints: params.patrolPoints ?? [
        { x: params.x, z: params.z },
        { x: params.x + 4, z: params.z - 3 },
      ],
      patrolIndex: 0,
      coverNode: null,
      flankSide: Math.random() > 0.5 ? 1 : -1,
      navPath: [],
      navPathIndex: 0,
      navRepathTimer: Math.random() * 0.4,
      footstepDistAccum: 0,
      commanderPhase: 1,
      commanderReinforced: false,
      deathDespawnTimer: 8.5,
      outOfSightTimer: 0,
      ragdoll: null,
      rig,
    };

    this.enemies.push(unit);
    if (this.assets?.hasSoldier()) {
      this.upgradeRigWithSoldier(unit);
    }
    return unit;
  }

  public alertNearbyOnGunshot(shotX: number, shotZ: number, radius = 44, currentStage = 3): void {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.state === 'dead') continue;
      const dist = Math.hypot(e.x - shotX, e.z - shotZ);
      // Future stage enemies only react if gunfire happens relatively close (< 26m)
      if (e.stageGroup > currentStage && dist > 26) continue;
      if (dist <= radius) {
        e.alerted = true;
        e.lastKnownPlayerX = shotX;
        e.lastKnownPlayerZ = shotZ;
        if (e.state === 'patrol') {
          e.state = 'alert';
          e.stateTimer = 0.35;
        }
      }
    }
  }

  public stunNearbyEnemies(x: number, y: number, z: number, radius = 13.5): number {
    let stunned = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.state === 'dead') continue;
      const dist = Math.hypot(e.x - x, e.y + 1.0 - y, e.z - z);
      if (dist <= radius) {
        stunned++;
        e.telegraphTimer = 0;
        e.burstRemaining = 0;
        e.fireCooldown = Math.max(e.fireCooldown, 2.35);
        e.hitFlashTimer = 0.3;
        e.stateTimer = Math.max(e.stateTimer, 1.4);
        if (e.state === 'engage') {
          e.state = 'seek_cover';
        }
      }
    }
    return stunned;
  }

  public damageEnemy(
    enemy: EnemyUnit,
    healthDmg: number,
    armorDmg: number,
    attackerX: number,
    attackerZ: number,
    impulse?: {
      dirX: number;
      dirY: number;
      dirZ: number;
      strength?: number;
      hitZone?: HitZone;
    },
  ): boolean {
    if (enemy.state === 'dead') return false;
    enemy.armor = Math.max(0, enemy.armor - armorDmg);
    enemy.hp = Math.max(0, enemy.hp - healthDmg);
    enemy.hitFlashTimer = 0.065;
    triggerRigDirectionalFlinch(
      enemy.rig,
      enemy.x - attackerX,
      enemy.z - attackerZ,
      enemy.yaw,
    );
    enemy.fireCooldown = Math.max(enemy.fireCooldown, 0.24);
    if (enemy.burstRemaining > 1) {
      enemy.burstRemaining -= 1;
    }
    enemy.alerted = true;
    enemy.lastKnownPlayerX = attackerX;
    enemy.lastKnownPlayerZ = attackerZ;

    if (enemy.hp <= 0) {
      enemy.state = 'dead';
      if (enemy.coverNode) {
        this.occupiedCover.delete(enemy.coverNode.id);
        enemy.coverNode = null;
      }
      if (enemy.archetype !== 'drone') {
        const fallbackDx = enemy.x - attackerX;
        const fallbackDz = enemy.z - attackerZ;
        const pose = extractRigRagdollPose(enemy.rig, {
          x: enemy.x,
          y: enemy.y,
          z: enemy.z,
          yaw: enemy.yaw,
          archetype: enemy.archetype,
        });
        enemy.ragdoll = createRagdollFromPose(pose, {
          dirX: impulse?.dirX ?? fallbackDx,
          dirY: impulse?.dirY ?? 0.22,
          dirZ: impulse?.dirZ ?? fallbackDz,
          strength: impulse?.strength ?? 5.6,
          hitZone: impulse?.hitZone ?? 'torso',
          seed: enemy.x * 13.7 + enemy.z * 7.3,
        });
      }
      return true;
    }

    if (enemy.state === 'patrol' || enemy.state === 'search') {
      enemy.state =
        enemy.archetype === 'rusher' ||
        enemy.archetype === 'breacher' ||
        enemy.archetype === 'drone'
          ? 'flank'
          : 'seek_cover';
      enemy.stateTimer = 2.0;
    }
    return false;
  }

  public getAliveCount(stageGroup?: number): number {
    let count = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.state === 'dead') continue;
      if (stageGroup === undefined || e.stageGroup === stageGroup) count++;
    }
    return count;
  }

  public getTotalCount(stageGroup?: number): number {
    if (stageGroup === undefined) return this.enemies.length;
    let count = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].stageGroup === stageGroup) count++;
    }
    return count;
  }

  public getAliveBoss(): EnemyUnit | null {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.state !== 'dead' && e.archetype === 'commander') return e;
    }
    return null;
  }

  private assignSquadRoles(): void {
    let suppressors = 0;
    let flankToggle = 1;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.state === 'dead' || !e.alerted) continue;

      if (e.archetype === 'sniper' || (e.y >= 3.2 && e.archetype !== 'rusher' && e.archetype !== 'breacher')) {
        e.squadRole = 'hold_elevated';
        continue;
      }
      if (e.archetype === 'breacher' || e.archetype === 'shield') {
        e.squadRole = 'breach';
        continue;
      }
      if (e.archetype === 'rusher' || e.archetype === 'drone') {
        e.squadRole = flankToggle > 0 ? 'flank_left' : 'flank_right';
        e.flankSide = flankToggle;
        flankToggle *= -1;
        continue;
      }
      if (suppressors < 2) {
        e.squadRole = 'suppress';
        suppressors++;
      } else {
        e.squadRole = flankToggle > 0 ? 'flank_left' : 'flank_right';
        e.flankSide = flankToggle;
        flankToggle *= -1;
      }
    }
  }

  public update(
    dt: number,
    playerPos: { x: number; y: number; z: number },
    playerAlive: boolean,
    colliders: readonly ColliderBox[],
    coverNodes: readonly CoverNode[],
    smokes: readonly SmokeVolume[] = [],
    difficultyTuning?: { spreadScale: number; reactionScale: number },
    maxFullRateMixers = 8,
    grenadeCadenceScale = 1.0,
    enemyOutlineColorHex: number | null = null,
    navQueryDynamic?: {
      openDoorIds?: ReadonlySet<string>;
      destroyedDestructibleIds?: ReadonlySet<string>;
    },
    playerStance: 'stand' | 'crouch' | 'prone' = 'stand',
    animateRigs = true,
    animDt = dt,
  ): {
    shots: EnemyShotEvent[];
    grenades: EnemyGrenadeEvent[];
    reloads: { x: number; z: number }[];
    footsteps: EnemyFootstepEvent[];
    commanderPhaseEvents: CommanderPhaseEvent[];
    barks: EnemyBarkEvent[];
  } {
    const spreadScale = difficultyTuning?.spreadScale ?? 1.0;
    const reactionScale = difficultyTuning?.reactionScale ?? 1.0;
    const shotEvents: EnemyShotEvent[] = [];
    const grenadeEvents: EnemyGrenadeEvent[] = [];
    const reloadEvents: { x: number; z: number }[] = [];
    const footstepEvents: EnemyFootstepEvent[] = [];
    const commanderPhaseEvents: CommanderPhaseEvent[] = [];
    const barkEvents: EnemyBarkEvent[] = [];
    this.squadGrenadeCooldown = Math.max(0, this.squadGrenadeCooldown - dt);
    this.squadBarkCooldown = Math.max(0, this.squadBarkCooldown - dt);
    const maybePushBark = (
      unit: EnemyUnit,
      kind: EnemyBarkEvent['kind'],
      urgent = false,
    ): void => {
      if (unit.archetype === 'drone') return;
      if (this.squadBarkCooldown > (urgent ? 1.0 : 0)) return;
      this.squadBarkCooldown = urgent ? 3.2 : 3.8 + Math.random() * 1.4;
      barkEvents.push({
        enemyId: unit.id,
        archetype: unit.archetype,
        kind,
        x: unit.x,
        y: unit.y + 1.55,
        z: unit.z,
      });
    };

    this.squadDirectorTimer -= dt;
    if (this.squadDirectorTimer <= 0) {
      this.squadDirectorTimer = 0.65;
      this.assignSquadRoles();
    }

    const navGrid = this.ensureNavGrid(colliders);
    const navOptions: NavQueryOptions = {
      smokes,
      openDoorIds: navQueryDynamic?.openDoorIds,
      destroyedDestructibleIds: navQueryDynamic?.destroyedDestructibleIds,
      maxExpansions: 1100,
    };
    let pathRequestsBudget = 4;

    let mixerPlan: ReadonlyMap<string, { shouldUpdate: boolean; stepDt: number }> | null = null;
    if (animateRigs) {
      let activeMixerCount = 0;
      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i];
        if (!e.rig.root.visible || !e.rig.soldier || e.ragdoll) continue;
        if (activeMixerCount >= this.mixerTargetsPool.length) {
          this.mixerTargetsPool.push({ id: e.id, x: e.x, y: e.y, z: e.z });
        } else {
          const slot = this.mixerTargetsPool[activeMixerCount];
          slot.id = e.id;
          slot.x = e.x;
          slot.y = e.y;
          slot.z = e.z;
        }
        activeMixerCount++;
      }
      this.mixerTargetsPool.length = activeMixerCount;
      mixerPlan = this.mixerScheduler.schedule(
        playerPos.x,
        playerPos.y,
        playerPos.z,
        this.mixerTargetsPool,
        animDt,
        maxFullRateMixers,
      );
    }

    // Rebuild occupied cover registry
    this.occupiedCover.clear();
    for (let i = 0; i < this.enemies.length; i++) {
      const cn = this.enemies[i].coverNode;
      if (cn && this.enemies[i].state !== 'dead') {
        this.occupiedCover.add(cn.id);
      }
    }

    // Attack token pool: up to 3 active shooters (2 suppressing + commander/close flanker)
    let activeShooters = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].state === 'engage' && this.enemies[i].burstRemaining > 0) {
        activeShooters++;
      }
    }

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.hitFlashTimer > 0) e.hitFlashTimer -= dt;
      if (e.navRepathTimer > 0) e.navRepathTimer -= dt;
      const mSlot = mixerPlan ? mixerPlan.get(e.id) : undefined;

      if (e.state === 'dead') {
        e.deathDespawnTimer -= dt;
        const despawnSinkY = e.deathDespawnTimer < 1.5 ? (1.5 - e.deathDespawnTimer) * 0.35 : 0;

        if (e.ragdoll) {
          if (!e.ragdoll.settled) {
            stepRagdoll(e.ragdoll, dt, colliders, this.terrainHeightFn);
          }
          if (animateRigs) {
            animateHumanoidRig(
              e.rig,
              {
                speed: 0,
                isSprinting: false,
                isCrouching: false,
                isGrounded: true,
                isAiming: false,
                isReloading: false,
                isDead: true,
                aimPitch: 0,
                hitFlashTimer: 0,
                telegraphActive: false,
                facingYaw: e.yaw,
                allowMixerUpdate: false,
                ragdollActive: true,
              },
              animDt,
            );
            if (!e.ragdoll.settled || despawnSinkY > 0) {
              applyRagdollToRig(e.rig, e.ragdoll, despawnSinkY);
            }
          }
          e.x = e.ragdoll.nodes[0].x;
          e.z = e.ragdoll.nodes[0].z;
        } else {
          if (e.archetype === 'drone') {
            const support = resolveGroundSupportY(e.x, e.y, e.z, 0.35, colliders, 0);
            if (e.y > support.groundY + 0.12) {
              e.vy -= 18 * dt;
              e.y = Math.max(support.groundY + 0.12, e.y + e.vy * dt);
            }
          }
          if (animateRigs) {
            animateHumanoidRig(
              e.rig,
              {
                speed: 0,
                isSprinting: false,
                isCrouching: false,
                isGrounded: true,
                isAiming: false,
                isReloading: false,
                isDead: true,
                aimPitch: 0,
                hitFlashTimer: 0,
                telegraphActive: false,
                facingYaw: e.yaw,
                allowMixerUpdate: mSlot ? mSlot.shouldUpdate : true,
                mixerDt: mSlot ? mSlot.stepDt : animDt,
              },
              animDt,
            );
          }
          e.rig.root.position.set(e.x, e.y - despawnSinkY, e.z);
        }

        if (e.deathDespawnTimer <= 0) {
          e.rig.root.visible = false;
        }
        continue;
      }

      const cfg = ARCHETYPE_CFG[e.archetype];
      const isDrone = e.archetype === 'drone';

      // 3-Phase Sector Commander escalation thresholds
      if (e.archetype === 'commander') {
        const hpRatio = e.hp / Math.max(1, e.maxHp);
        if (e.commanderPhase === 1 && hpRatio <= 0.65) {
          e.commanderPhase = 2;
          e.state = 'flank';
          e.stateTimer = 2.5;
          commanderPhaseEvents.push({ phase: 2, x: e.x, y: e.y, z: e.z });
        } else if (e.commanderPhase <= 2 && hpRatio <= 0.30) {
          e.commanderPhase = 3;
          e.state = 'engage';
          e.stateTimer = 3.0;
          e.fireCooldown = 0.25;
          commanderPhaseEvents.push({ phase: 3, x: e.x, y: e.y, z: e.z });
        }
      }

      const eyeY = isDrone ? e.y + 0.32 : e.isCrouching ? e.y + 1.08 : e.y + 1.56;
      const playerEyeY =
        playerPos.y +
        (playerStance === 'prone' ? 0.38 : playerStance === 'crouch' ? 1.02 : 1.48);
      const dxP = playerPos.x - e.x;
      const dzP = playerPos.z - e.z;
      const distP = Math.hypot(dxP, dzP);

      // Vision check (cone or alerted proximity)
      let canSeePlayer = false;
      const maxSightRange = e.archetype === 'sniper' ? 78 : 56;
      if (playerAlive && distP < maxSightRange) {
        const fwdX = -Math.sin(e.yaw);
        const fwdZ = -Math.cos(e.yaw);
        const toPX = dxP / Math.max(0.01, distP);
        const toPZ = dzP / Math.max(0.01, distP);
        const dot = fwdX * toPX + fwdZ * toPZ;
        if (e.alerted || dot > 0.25 || distP < 8) {
          canSeePlayer = hasLineOfSight(
            e.x,
            eyeY,
            e.z,
            playerPos.x,
            playerEyeY,
            playerPos.z,
            colliders,
            smokes,
          );
        }
      }

      if (canSeePlayer) {
        e.alerted = true;
        e.outOfSightTimer = 0;
        e.lastKnownPlayerX = playerPos.x;
        e.lastKnownPlayerY = playerEyeY;
        e.lastKnownPlayerZ = playerPos.z;

        // Breachers throw flashbangs when closing in; Commanders lob frags under pressure
        if (
          (e.archetype === 'breacher' || e.archetype === 'commander') &&
          this.squadGrenadeCooldown <= 0 &&
          distP >= 8.5 &&
          distP <= 23.5
        ) {
          const kind = e.archetype === 'breacher' ? 'flash' : 'frag';
          this.squadGrenadeCooldown = (e.archetype === 'breacher' ? 9.5 : 10.5) * grenadeCadenceScale;
          e.fireCooldown = Math.max(e.fireCooldown, 1.0);
          grenadeEvents.push({
            enemyId: e.id,
            kind,
            ox: e.x - Math.sin(e.yaw) * 0.45,
            oy: e.y + 1.52,
            oz: e.z - Math.cos(e.yaw) * 0.45,
            tx: playerPos.x + (Math.random() - 0.5) * 1.4,
            ty: playerPos.y + 0.25,
            tz: playerPos.z + (Math.random() - 0.5) * 1.4,
          });
          maybePushBark(e, 'grenade', true);
        }
      } else if (e.alerted && playerAlive) {
        e.outOfSightTimer += dt;
        const dLast = Math.hypot(e.lastKnownPlayerX - e.x, e.lastKnownPlayerZ - e.z);
        if (
          e.archetype !== 'rusher' &&
          e.archetype !== 'drone' &&
          this.squadGrenadeCooldown <= 0 &&
          e.outOfSightTimer > 4.2 &&
          dLast >= 8.5 &&
          dLast <= 25
        ) {
          const kind = e.archetype === 'breacher' ? 'flash' : 'frag';
          this.squadGrenadeCooldown = 13.5 * grenadeCadenceScale;
          e.outOfSightTimer = 0;
          e.fireCooldown = 1.1;
          grenadeEvents.push({
            enemyId: e.id,
            kind,
            ox: e.x - Math.sin(e.yaw) * 0.45,
            oy: e.y + 1.52,
            oz: e.z - Math.cos(e.yaw) * 0.45,
            tx: e.lastKnownPlayerX + (Math.random() - 0.5) * 1.4,
            ty: playerPos.y + 0.2,
            tz: e.lastKnownPlayerZ + (Math.random() - 0.5) * 1.4,
          });
          maybePushBark(e, 'grenade', true);
        }
      }

      e.stateTimer -= dt;
      e.fireCooldown = Math.max(0, e.fireCooldown - dt);

      let moveTargetX = e.x;
      let moveTargetY = e.y;
      let moveTargetZ = e.z;
      let wantsMove = false;
      let isSprinting = false;
      let isCrouching = false;
      let isAiming = false;

      // State Machine Transitions & Behaviors
      if (e.state === 'patrol') {
        if (canSeePlayer || e.alerted) {
          e.state = 'alert';
          e.stateTimer = 0.22;
          if (canSeePlayer) maybePushBark(e, 'contact');
        } else if (e.patrolPoints.length > 0) {
          const wp = e.patrolPoints[e.patrolIndex];
          const dWp = Math.hypot(wp.x - e.x, wp.z - e.z);
          if (dWp < 0.85) {
            e.patrolIndex = (e.patrolIndex + 1) % e.patrolPoints.length;
          } else {
            moveTargetX = wp.x;
            moveTargetY = e.y;
            moveTargetZ = wp.z;
            wantsMove = true;
          }
        }
      } else if (e.state === 'alert') {
        if (e.stateTimer <= 0) {
          if (e.archetype === 'rusher' || e.archetype === 'breacher' || e.archetype === 'drone') {
            e.state = 'flank';
            e.stateTimer = 2.6;
            maybePushBark(e, 'flank');
          } else if (e.archetype === 'shield') {
            e.state = 'engage';
            e.stateTimer = 2.6;
          } else {
            const cover = findBestCoverPoint(
              e.x,
              e.z,
              e.lastKnownPlayerX,
              e.lastKnownPlayerZ,
              coverNodes,
              this.occupiedCover,
              cfg.preferredRange,
              e.y,
            );
            if (cover) {
              e.coverNode = cover;
              this.occupiedCover.add(cover.id);
              e.state = 'seek_cover';
              e.stateTimer = 3.5;
            } else {
              e.state = 'engage';
              e.stateTimer = 2.2;
            }
          }
        }
      } else if (e.state === 'seek_cover') {
        if (!e.coverNode) {
          e.state = 'engage';
          e.stateTimer = 2.0;
        } else {
          const dCov = Math.hypot(e.coverNode.x - e.x, e.coverNode.z - e.z);
          if (dCov > 0.7 && e.stateTimer > 0) {
            moveTargetX = e.coverNode.x;
            moveTargetY = e.coverNode.y;
            moveTargetZ = e.coverNode.z;
            wantsMove = true;
            isSprinting = e.archetype !== 'shield' && e.archetype !== 'heavy';
          } else {
            e.state = 'engage';
            e.stateTimer = 2.6;
          }
        }
      } else if (e.state === 'flank') {
        isSprinting = distP > 9.5 && e.archetype !== 'shield';
        isAiming = distP <= 16;
        if (distP > (isDrone ? 11.5 : 5.5)) {
          const inv = 1 / Math.max(0.1, distP);
          const sideSign =
            e.squadRole === 'flank_left' ? -1 : e.squadRole === 'flank_right' ? 1 : e.flankSide;
          const perpX = (-dzP * inv) * sideSign;
          const perpZ = (dxP * inv) * sideSign;
          const radialAdvance = isDrone ? 4.5 : Math.min(11, Math.max(4.5, distP * 0.48));
          const lateralOffset = isDrone ? 8.5 : 7.5;
          moveTargetX = Math.max(-68, Math.min(68, playerPos.x - dxP * inv * radialAdvance + perpX * lateralOffset));
          moveTargetY = playerPos.y;
          moveTargetZ = Math.max(-68, Math.min(68, playerPos.z - dzP * inv * radialAdvance + perpZ * lateralOffset));
          wantsMove = true;
        }
        if (canSeePlayer && distP < (isDrone ? 24 : 16) && e.stateTimer <= 1.2) {
          e.state = 'engage';
          e.stateTimer = 2.2;
        } else if (!canSeePlayer && e.stateTimer <= 0) {
          e.state = 'search';
          e.stateTimer = 4.0;
        }
      } else if (e.state === 'reload') {
        isCrouching = !isDrone && e.coverNode !== null;
        e.reloadTimer -= dt;
        if (e.reloadTimer <= 0) {
          e.mag = WEAPON_SPECS[e.weaponId].magSize;
          e.state = canSeePlayer ? 'engage' : 'search';
          e.stateTimer = 2.4;
        }
      } else if (e.state === 'search') {
        const dLast = Math.hypot(e.lastKnownPlayerX - e.x, e.lastKnownPlayerZ - e.z);
        if (canSeePlayer) {
          e.state = 'engage';
          e.stateTimer = 2.4;
        } else if (dLast > 1.8 && e.stateTimer > 0) {
          moveTargetX = e.lastKnownPlayerX;
          moveTargetY = e.lastKnownPlayerY;
          moveTargetZ = e.lastKnownPlayerZ;
          wantsMove = true;
        } else if (e.stateTimer <= 0) {
          e.alerted = false;
          e.state = 'patrol';
        }
      } else if (e.state === 'engage') {
        isAiming = true;
        isCrouching =
          !isDrone &&
          e.archetype !== 'shield' &&
          e.coverNode !== null &&
          e.coverNode.halfHeight < 0.9 &&
          e.burstRemaining <= 0;

        // Archetype-specific spacing & Commander Phase 3 overdrive push during engage
        if (e.archetype === 'shield' && distP > 6.5) {
          const inv = 1 / Math.max(0.1, distP);
          moveTargetX = e.x + dxP * inv * 3.0;
          moveTargetY = playerPos.y;
          moveTargetZ = e.z + dzP * inv * 3.0;
          wantsMove = true;
        } else if (e.archetype === 'commander' && e.commanderPhase === 3 && distP > 9.5) {
          moveTargetX = playerPos.x;
          moveTargetY = playerPos.y;
          moveTargetZ = playerPos.z;
          wantsMove = true;
          isSprinting = true;
        } else if (e.archetype === 'sniper' && distP < 13.0) {
          const inv = 1 / Math.max(0.1, distP);
          moveTargetX = e.x - dxP * inv * 4.5;
          moveTargetY = e.y;
          moveTargetZ = e.z - dzP * inv * 4.5;
          wantsMove = true;
        } else if (isDrone && distP > 5.0) {
          const inv = 1 / Math.max(0.1, distP);
          const perpX = (-dzP * inv) * e.flankSide;
          const perpZ = (dxP * inv) * e.flankSide;
          moveTargetX = e.x + perpX * 3.5 + (distP > 17 ? dxP * inv * 1.5 : 0);
          moveTargetY = e.y;
          moveTargetZ = e.z + perpZ * 3.5 + (distP > 17 ? dzP * inv * 1.5 : 0);
          wantsMove = true;
        }

        if (!canSeePlayer) {
          if (e.stateTimer <= 0) {
            e.state =
              e.archetype === 'rusher' ||
              e.archetype === 'breacher' ||
              e.archetype === 'drone' ||
              e.squadRole === 'flank_left' ||
              e.squadRole === 'flank_right'
                ? 'flank'
                : 'search';
            e.stateTimer = 3.2;
            e.burstRemaining = 0;
            e.telegraphTimer = 0;
          }
        } else {
          // Firing burst logic with visible telegraph & Commander Phase 3 overdrive bursts
          if (e.mag <= 0) {
            e.state = 'reload';
            e.reloadTimer = 2.0;
            e.burstRemaining = 0;
            e.telegraphTimer = 0;
            reloadEvents.push({ x: e.x, z: e.z });
            maybePushBark(e, 'reload');
          } else if (e.burstRemaining <= 0 && e.telegraphTimer <= 0 && e.fireCooldown <= 0) {
            if (activeShooters < 3 || distP < 10 || e.archetype === 'commander') {
              const baseTel =
                e.archetype === 'sniper'
                  ? 0.72
                  : e.archetype === 'commander' && e.commanderPhase === 3
                    ? 0.24
                    : 0.34;
              e.telegraphTimer = baseTel * reactionScale;
              e.burstRemaining =
                e.weaponId === 'shotgun' || e.weaponId === 'sniper'
                  ? 1
                  : e.weaponId === 'smg'
                    ? isDrone
                      ? 3
                      : 5
                    : e.archetype === 'commander'
                      ? e.commanderPhase === 3
                        ? 6
                        : 4
                      : 3;
              activeShooters++;
            } else {
              e.state = 'seek_cover';
              e.stateTimer = 1.6;
            }
          } else if (e.telegraphTimer > 0) {
            e.telegraphTimer -= dt;
          } else if (e.burstRemaining > 0 && e.fireCooldown <= 0) {
            const wSpec = WEAPON_SPECS[e.weaponId];
            const commanderRateMult =
              e.archetype === 'commander' && e.commanderPhase === 3 ? 0.78 : 1.0;
            e.fireCooldown =
              (e.archetype === 'sniper'
                ? 1.65 * reactionScale
                : (60 / (wSpec.fireRateRpm * 0.72)) * reactionScale) * commanderRateMult;
            e.burstRemaining--;
            e.mag--;
            e.rig.recoilKick = 1.0;

            const tx = playerPos.x - e.x;
            const aimTargetOffsetY =
              playerStance === 'prone' ? 0.34 : playerStance === 'crouch' ? 0.92 : 1.32;
            const ty = playerPos.y + aimTargetOffsetY - eyeY;
            const tz = playerPos.z - e.z;
            const tLen = Math.max(0.1, Math.hypot(tx, ty, tz));
            const spread = cfg.accuracySpread * spreadScale;
            const sx = tx / tLen + (Math.random() - 0.5) * spread;
            const sy = ty / tLen + (Math.random() - 0.5) * spread * 0.7;
            const sz = tz / tLen + (Math.random() - 0.5) * spread;
            const sLen = Math.hypot(sx, sy, sz);

            shotEvents.push({
              enemyId: e.id,
              weaponId: e.weaponId,
              ox: e.x - Math.sin(e.yaw) * 0.45,
              oy: eyeY - (isDrone ? 0.06 : 0.14),
              oz: e.z - Math.cos(e.yaw) * 0.45,
              dx: sx / sLen,
              dy: sy / sLen,
              dz: sz / sLen,
            });
          }

          // Reposition after burst finishes
          if (e.stateTimer <= 0 && e.burstRemaining <= 0) {
            if (e.archetype === 'rusher' || e.archetype === 'breacher' || e.archetype === 'drone') {
              e.flankSide *= Math.random() > 0.45 ? -1 : 1;
              e.state = 'flank';
              e.stateTimer = 2.2;
            } else if (e.archetype === 'shield') {
              e.stateTimer = 2.0;
            } else {
              const newCover = findBestCoverPoint(
                e.x,
                e.z,
                playerPos.x,
                playerPos.z,
                coverNodes,
                this.occupiedCover,
                cfg.preferredRange,
                e.y,
              );
              if (newCover) {
                if (e.coverNode) this.occupiedCover.delete(e.coverNode.id);
                e.coverNode = newCover;
                this.occupiedCover.add(newCover.id);
                e.state = 'seek_cover';
                e.stateTimer = 2.4;
              } else {
                e.stateTimer = 1.8;
              }
            }
          }
        }
      }

      e.isCrouching = isCrouching;

      // 2.5D NavGrid A* steering for ground units (bounded per-frame budget)
      let steerX = moveTargetX;
      let steerZ = moveTargetZ;
      if (wantsMove && !isDrone) {
        const goalDist = Math.hypot(moveTargetX - e.x, moveTargetZ - e.z);
        if (goalDist > 2.4) {
          if (
            pathRequestsBudget > 0 &&
            (e.navRepathTimer <= 0 || e.navPath.length === 0 || e.navPathIndex >= e.navPath.length)
          ) {
            e.navPath = navGrid.findPath(
              e.x,
              e.y,
              e.z,
              moveTargetX,
              moveTargetY,
              moveTargetZ,
              navOptions,
            );
            e.navPathIndex = e.navPath.length > 1 ? 1 : 0;
            e.navRepathTimer = 0.55 + Math.random() * 0.25;
            pathRequestsBudget--;
          }
          while (
            e.navPathIndex < e.navPath.length &&
            Math.hypot(e.navPath[e.navPathIndex].x - e.x, e.navPath[e.navPathIndex].z - e.z) < 1.05
          ) {
            e.navPathIndex++;
          }
          if (e.navPathIndex < e.navPath.length) {
            steerX = e.navPath[e.navPathIndex].x;
            steerZ = e.navPath[e.navPathIndex].z;
          }
        }
      } else if (!wantsMove) {
        e.navPath = [];
        e.navPathIndex = 0;
      }

      // Apply movement acceleration/deceleration & collision
      const bossPhaseSpeed =
        e.archetype === 'commander' && e.commanderPhase >= 2 ? 1.18 : 1.0;
      const targetSpeed = wantsMove
        ? cfg.moveSpeed * bossPhaseSpeed * (isSprinting ? 1.25 : 0.72)
        : 0;
      let goalVx = 0;
      let goalVz = 0;
      if (wantsMove) {
        const mdx = steerX - e.x;
        const mdz = steerZ - e.z;
        const mLen = Math.hypot(mdx, mdz);
        if (mLen > 0.05) {
          goalVx = (mdx / mLen) * targetSpeed;
          goalVz = (mdz / mLen) * targetSpeed;
        }
      }

      const accel = wantsMove ? 10 : 12;
      e.vx = THREE.MathUtils.damp(e.vx, goalVx, accel, dt);
      e.vz = THREE.MathUtils.damp(e.vz, goalVz, accel, dt);

      const prevX = e.x;
      const prevZ = e.z;
      e.x += e.vx * dt;
      e.z += e.vz * dt;

      if (isDrone) {
        const capPos = { x: e.x, y: 0.4, z: e.z };
        resolveCapsuleXZ(capPos, 0.36, 1.4, colliders, 0);
        e.x = capPos.x;
        e.z = capPos.z;
        const support = resolveGroundSupportY(e.x, 1.8, e.z, 0.36, colliders, 0);
        const targetHoverY = Math.max(2.55, support.groundY + 2.35);
        e.y = THREE.MathUtils.damp(e.y, targetHoverY, 6, dt);
        e.vy = 0;
      } else {
        const capPos = { x: e.x, y: e.y, z: e.z };
        const stepRes = resolveCapsuleXZ(capPos, 0.38, 1.78, colliders, 0.44);
        e.x = capPos.x;
        e.z = capPos.z;
        if (stepRes.steppedUpY !== null && stepRes.steppedUpY > e.y) {
          e.y = stepRes.steppedUpY;
        }

        const support = resolveGroundSupportY(e.x, e.y, e.z, 0.38, colliders, 0);
        if (e.y > support.groundY + 0.02) {
          e.vy -= 22 * dt;
          e.y = Math.max(support.groundY, e.y + e.vy * dt);
        } else {
          e.y = support.groundY;
          e.vy = 0;
        }

        // Gait-synced spatial enemy footsteps for tactical audio awareness
        const stepDist = Math.hypot(e.x - prevX, e.z - prevZ);
        if (stepDist > 0.002) {
          e.footstepDistAccum += stepDist;
          const stride = isSprinting ? 1.85 : 1.45;
          if (e.footstepDistAccum >= stride) {
            e.footstepDistAccum -= stride;
            footstepEvents.push({
              x: e.x,
              y: e.y,
              z: e.z,
              sprinting: isSprinting,
              heavy: e.archetype === 'heavy' || e.archetype === 'commander',
            });
          }
        }
      }

      // Smooth facing yaw (face player when engaging/aiming, else face velocity)
      let desiredYaw = e.yaw;
      if (isAiming && (canSeePlayer || e.alerted)) {
        desiredYaw = Math.atan2(-(e.lastKnownPlayerX - e.x), -(e.lastKnownPlayerZ - e.z));
      } else if (Math.hypot(e.vx, e.vz) > 0.3) {
        desiredYaw = Math.atan2(-e.vx, -e.vz);
      }
      let angleDiff = desiredYaw - e.yaw;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      e.yaw += angleDiff * Math.min(1, dt * 8.5);

      const moveSpeed = Math.hypot(e.vx, e.vz);
      const aimPitch = canSeePlayer
        ? Math.atan2(playerEyeY - eyeY, Math.max(1, distP))
        : 0;

      e.rig.root.position.set(e.x, e.y, e.z);
      e.rig.root.rotation.y = e.yaw;

      if (animateRigs) {
        animateHumanoidRig(
          e.rig,
          {
            speed: moveSpeed,
            isSprinting,
            isCrouching,
            isGrounded: !isDrone,
            isAiming,
            isAds: isAiming,
            isReloading: e.state === 'reload',
            isDead: false,
            aimPitch,
            hitFlashTimer: e.hitFlashTimer,
            telegraphActive: e.telegraphTimer > 0,
            weaponId: e.weaponId,
            reloadProgress:
              e.state === 'reload'
                ? Math.max(0, 1 - e.reloadTimer / WEAPON_SPECS[e.weaponId].reloadTime)
                : 0,
            moveVelX: e.vx,
            moveVelZ: e.vz,
            facingYaw: e.yaw,
            velY: e.vy,
            leftGroundY: e.y,
            rightGroundY: e.y,
            allowMixerUpdate: mSlot ? mSlot.shouldUpdate : true,
            mixerDt: mSlot ? mSlot.stepDt : animDt,
            enemyOutlineColorHex,
          },
          animDt,
        );
      }
    }

    return {
      shots: shotEvents,
      grenades: grenadeEvents,
      reloads: reloadEvents,
      footsteps: footstepEvents,
      commanderPhaseEvents,
      barks: barkEvents,
    };
  }

  public disposeAll(): void {
    for (const e of this.enemies) {
      e.rig.soldier?.mixer.stopAllAction();
      e.rig.root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) {
          mesh.geometry.dispose();
        }
      });
      if (e.rig.soldier) {
        for (const m of e.rig.soldier.flashMaterials) {
          m.dispose();
        }
      }
      this.scene.remove(e.rig.root);
    }
    this.enemies = [];
    this.occupiedCover.clear();
    this.mixerScheduler.clear();
    this.mixerTargetsPool.length = 0;
  }
}
