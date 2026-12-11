import * as THREE from 'three';
import {
  matchesActionKeyCode,
  normalizeGamepadAxes,
  type GamepadAxesOutput,
} from '../inputConfig';
import { MOVEMENT_CONFIG } from '../movementConfig';
import { computeOpticalAdsSensitivityScale, resolveModifiedWeaponSpec } from '../weapons';
import type { EngineContext } from './EngineContext';
import type { HudBridge } from './HudBridge';
import type { RenderPipeline } from './RenderPipeline';

export interface InputActions {
  startNewMission: () => void;
  pauseGame: () => void;
  resumeGame: () => void;
  requestPointerLockSafe: () => void;
  switchWeapon: (slotIndex: number) => void;
  cycleGrenadeType: () => void;
  throwGrenade: () => void;
  beginGrenadeCook?: () => void;
  releaseGrenadeCook?: () => void;
  triggerMeleeStrike: () => void;
  startReload: () => void;
  tryInteract: () => void;
  cycleActiveFireMode: () => void;
  closeQuartermaster?: () => void;
  skipHoldoutIntermission?: () => void;
  togglePerfOverlay?: () => void;
  toggleGeoOverlay?: () => void;
  toggleAudioDebug?: () => void;
  toggleMovementDebug?: () => void;
}

const _gpAxes: GamepadAxesOutput = { moveX: 0, moveY: 0, lookX: 0, lookY: 0 };

export class InputController {
  private bound = false;
  private prevGamepadButtons: boolean[] = new Array(18).fill(false);

  constructor(
    private ctx: EngineContext,
    private pipeline: RenderPipeline,
    private hudBridge: HudBridge,
    private actions: InputActions,
  ) {}

  public setKeyRebinding(active: boolean): void {
    this.ctx.keyRebinding = active;
    if (active) {
      this.ctx.keys.clear();
    }
  }

  private getAdsSensitivityMultiplier(): number {
    if (!this.ctx.isAds) return 1.0;
    const slot = this.ctx.weapons[this.ctx.activeSlotIndex];
    const spec = resolveModifiedWeaponSpec(slot.id, this.ctx.settings.weaponMods);
    return computeOpticalAdsSensitivityScale(this.ctx.settings.fov, spec.adsFov);
  }

  public bindEvents(): void {
    if (this.bound) return;
    this.bound = true;
    window.addEventListener('resize', this.pipeline.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('touchstart', this.onTouchStartGlobal, { passive: true });
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
  }

  public dispose(): void {
    if (!this.bound) return;
    this.bound = false;
    window.removeEventListener('resize', this.pipeline.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('touchstart', this.onTouchStartGlobal);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
  }

  public pollGamepad(dt: number): void {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return;
    }
    const pads = navigator.getGamepads();
    let pad: Gamepad | null = null;
    for (let i = 0; i < pads.length; i++) {
      const candidate = pads[i];
      if (candidate && candidate.connected) {
        pad = candidate;
        break;
      }
    }

    if (!pad) {
      if (this.ctx.gamepadConnected) {
        const hadRbHeld = this.prevGamepadButtons[5] ?? false;
        this.ctx.gamepadConnected = false;
        this.ctx.gamepadMoveX = 0;
        this.ctx.gamepadMoveY = 0;
        this.ctx.gamepadSprint = false;
        this.ctx.gamepadFireHeld = false;
        this.ctx.gamepadAdsHeld = false;
        this.ctx.gamepadCrouchHeld = false;
        this.prevGamepadButtons.fill(false);
        if (hadRbHeld) {
          this.actions.releaseGrenadeCook?.();
        }
        this.hudBridge.pushHudSnapshot(this.ctx);
      }
      return;
    }

    if (!this.ctx.gamepadConnected) {
      this.ctx.gamepadConnected = true;
      this.hudBridge.pushHudSnapshot(this.ctx);
    }

    const buttons = pad.buttons;
    const isPressed = (idx: number): boolean => Boolean(buttons[idx]?.pressed);
    const justPressed = (idx: number): boolean => {
      const now = isPressed(idx);
      const prev = this.prevGamepadButtons[idx] ?? false;
      this.prevGamepadButtons[idx] = now;
      return now && !prev;
    };

    // Start (9): Pause / Resume
    const startPressed = justPressed(9);
    const aPressed = justPressed(0);
    const bPressed = justPressed(1);
    const xPressed = justPressed(2);
    const yPressed = justPressed(3);
    const lbPressed = justPressed(4);
    const prevRbHeld = this.prevGamepadButtons[5] ?? false;
    const rbNow = isPressed(5);
    this.prevGamepadButtons[5] = rbNow;
    const rbJustPressed = rbNow && !prevRbHeld;
    const rbJustReleased = !rbNow && prevRbHeld;
    const l3Pressed = isPressed(10);
    const r3Pressed = justPressed(11);
    const dpadRight = justPressed(15);
    const dpadLeft = justPressed(14);
    const dpadUp = justPressed(12);
    const dpadDown = justPressed(13);
    const selectPressed = justPressed(8);

    if (startPressed) {
      if (this.ctx.phase === 'playing') {
        this.actions.pauseGame();
        return;
      }
      if (this.ctx.phase === 'paused') {
        this.actions.resumeGame();
        return;
      }
    }

    if (this.ctx.phase !== 'playing' || this.ctx.shopOpen) {
      this.ctx.gamepadMoveX = 0;
      this.ctx.gamepadMoveY = 0;
      this.ctx.gamepadSprint = false;
      this.ctx.gamepadFireHeld = false;
      this.ctx.gamepadAdsHeld = false;
      this.ctx.gamepadCrouchHeld = false;
      return;
    }

    const lx = pad.axes[0] ?? 0;
    const ly = pad.axes[1] ?? 0;
    const rx = pad.axes[2] ?? 0;
    const ry = pad.axes[3] ?? 0;
    normalizeGamepadAxes(lx, ly, rx, ry, _gpAxes, 0.16);

    this.ctx.gamepadMoveX = _gpAxes.moveX;
    this.ctx.gamepadMoveY = _gpAxes.moveY;
    this.ctx.gamepadSprint = l3Pressed || _gpAxes.moveY > 0.88;

    if (Math.abs(_gpAxes.lookX) > 0.001 || Math.abs(_gpAxes.lookY) > 0.001) {
      const adsSensScale = this.getAdsSensitivityMultiplier();
      const lookSpeed = 2.6 * this.ctx.settings.sensitivity * adsSensScale;
      const ySign = this.ctx.settings.invertY ? -1 : 1;
      this.ctx.playerYaw -= _gpAxes.lookX * lookSpeed * dt;
      this.ctx.playerPitch = THREE.MathUtils.clamp(
        this.ctx.playerPitch - _gpAxes.lookY * lookSpeed * ySign * dt,
        -1.38,
        1.38,
      );
      this.ctx.swayX = THREE.MathUtils.clamp(
        this.ctx.swayX - _gpAxes.lookX * 0.0028,
        -0.024,
        0.024,
      );
      this.ctx.swayY = THREE.MathUtils.clamp(
        this.ctx.swayY + _gpAxes.lookY * 0.0028,
        -0.024,
        0.024,
      );
    }

    // LT (6) ADS, RT (7) Fire
    const ltValue = buttons[6]?.value ?? (buttons[6]?.pressed ? 1 : 0);
    const rtValue = buttons[7]?.value ?? (buttons[7]?.pressed ? 1 : 0);
    this.ctx.gamepadAdsHeld = ltValue > 0.32;

    const fireNow = rtValue > 0.35;
    if (fireNow && !this.ctx.gamepadFireHeld) {
      this.ctx.audio.unlock();
      this.ctx.fireBuffered = true;
    }
    if (!fireNow && this.ctx.gamepadFireHeld) {
      this.ctx.semiTriggerReleased = true;
    }
    this.ctx.gamepadFireHeld = fireNow;

    if (aPressed) {
      this.ctx.audio.unlock();
      this.ctx.jumpBufferedTimer = MOVEMENT_CONFIG.jumpBufferSec;
    }
    if (bPressed) {
      if (this.ctx.gamepadProneActive) {
        this.ctx.gamepadProneActive = false;
        this.ctx.gamepadCrouchHeld = true;
      } else {
        this.ctx.gamepadCrouchHeld = !this.ctx.gamepadCrouchHeld;
      }
    }
    if (dpadDown) {
      this.ctx.gamepadProneActive = !this.ctx.gamepadProneActive;
      if (this.ctx.gamepadProneActive) {
        this.ctx.gamepadCrouchHeld = false;
      }
    }
    if (xPressed) {
      this.ctx.audio.unlock();
      if (this.hudBridge.getInteractionPrompt(this.ctx) !== null) {
        this.actions.tryInteract();
      } else {
        this.actions.startReload();
      }
    }
    if (yPressed) {
      const next = (this.ctx.activeSlotIndex + 1) % this.ctx.weapons.length;
      this.actions.switchWeapon(next);
    }
    if (lbPressed) {
      this.actions.cycleGrenadeType();
    }
    if (rbJustPressed) {
      this.ctx.audio.unlock();
      if (this.actions.beginGrenadeCook) {
        this.actions.beginGrenadeCook();
      } else {
        this.actions.throwGrenade();
      }
    }
    if (rbJustReleased) {
      this.actions.releaseGrenadeCook?.();
    }
    if (r3Pressed) {
      this.ctx.audio.unlock();
      this.actions.triggerMeleeStrike();
    }
    if (dpadUp) {
      this.actions.cycleActiveFireMode();
    }
    if (selectPressed) {
      this.ctx.settings.perspective = this.ctx.settings.perspective === 'fps' ? 'tps' : 'fps';
      if (this.ctx.settings.perspective === 'tps') this.ctx.inspectTimer = 0;
      this.hudBridge.pushHudSnapshot(this.ctx);
    }
    if (dpadLeft) {
      this.ctx.touchLeanTarget = this.ctx.touchLeanTarget === -1 ? 0 : -1;
    } else if (dpadRight) {
      this.ctx.touchLeanTarget = this.ctx.touchLeanTarget === 1 ? 0 : 1;
    }
  }

  public setTouchActive(active: boolean): void {
    this.ctx.touchActive = active;
  }

  public setVirtualMove(nx: number, ny: number, sprint: boolean): void {
    this.ctx.touchActive = true;
    this.ctx.virtualMoveX = THREE.MathUtils.clamp(nx, -1, 1);
    this.ctx.virtualMoveY = THREE.MathUtils.clamp(ny, -1, 1);
    this.ctx.virtualSprint = sprint;
  }

  public addLookDelta(dx: number, dy: number): void {
    if (this.ctx.phase !== 'playing') return;
    this.ctx.touchActive = true;
    const adsSensScale = this.getAdsSensitivityMultiplier();
    const sens = 0.0032 * this.ctx.settings.sensitivity * adsSensScale;
    const ySign = this.ctx.settings.invertY ? -1 : 1;
    this.ctx.playerYaw -= dx * sens;
    this.ctx.playerPitch = THREE.MathUtils.clamp(
      this.ctx.playerPitch - dy * sens * ySign,
      -1.38,
      1.38,
    );
    if (this.ctx.recoilPitch > 0.002 && dy * ySign > 0) {
      this.ctx.manualRecoilCompPitch = Math.min(
        this.ctx.recoilPitch + 0.05,
        this.ctx.manualRecoilCompPitch + Math.abs(dy * sens),
      );
    }
    this.ctx.swayX = THREE.MathUtils.clamp(this.ctx.swayX - dx * 0.00018, -0.024, 0.024);
    this.ctx.swayY = THREE.MathUtils.clamp(this.ctx.swayY + dy * 0.00018, -0.024, 0.024);
  }

  public setTouchFire(held: boolean): void {
    this.ctx.touchActive = true;
    this.ctx.audio.unlock();
    if (held && !this.ctx.touchFireHeld) {
      this.ctx.fireBuffered = true;
    }
    if (!held) {
      this.ctx.semiTriggerReleased = true;
    }
    this.ctx.touchFireHeld = held;
  }

  public toggleTouchAds(): void {
    this.ctx.touchActive = true;
    this.ctx.audio.unlock();
    this.ctx.touchAdsActive = !this.ctx.touchAdsActive;
    this.hudBridge.pushHudSnapshot(this.ctx);
  }

  public toggleTouchCrouch(): void {
    this.ctx.touchActive = true;
    this.ctx.touchCrouchActive = !this.ctx.touchCrouchActive;
    if (this.ctx.touchCrouchActive) {
      this.ctx.touchProneActive = false;
    }
    this.hudBridge.pushHudSnapshot(this.ctx);
  }

  public toggleTouchProne(): void {
    this.ctx.touchActive = true;
    this.ctx.touchProneActive = !this.ctx.touchProneActive;
    if (this.ctx.touchProneActive) {
      this.ctx.touchCrouchActive = false;
    }
    this.hudBridge.pushHudSnapshot(this.ctx);
  }

  public toggleTouchHoldBreath(): void {
    this.ctx.touchActive = true;
    this.ctx.audio.unlock();
    this.ctx.touchHoldBreathActive = !this.ctx.touchHoldBreathActive;
    this.hudBridge.pushHudSnapshot(this.ctx);
  }

  public triggerTouchJump(): void {
    this.ctx.touchActive = true;
    this.ctx.audio.unlock();
    this.ctx.jumpBufferedTimer = MOVEMENT_CONFIG.jumpBufferSec;
  }

  public setTouchLean(dir: -1 | 0 | 1): void {
    this.ctx.touchActive = true;
    this.ctx.touchLeanTarget = this.ctx.touchLeanTarget === dir ? 0 : dir;
    this.hudBridge.pushHudSnapshot(this.ctx);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.ctx.keyRebinding) {
      return;
    }

    if (e.code === 'F3' || (e.shiftKey && e.code === 'KeyP')) {
      e.preventDefault();
      this.actions.togglePerfOverlay?.();
      return;
    }

    if (e.shiftKey && e.code === 'KeyG') {
      e.preventDefault();
      this.actions.toggleGeoOverlay?.();
      return;
    }

    if (e.code === 'F4') {
      e.preventDefault();
      this.actions.toggleAudioDebug?.();
      return;
    }

    if (e.code === 'F6') {
      e.preventDefault();
      this.actions.toggleMovementDebug?.();
      return;
    }

    const binds = this.ctx.settings.keybinds;

    if (this.ctx.phase === 'title') {
      const target = e.target as HTMLElement | null;
      const inInteractiveInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'BUTTON' || target.tagName === 'SELECT');
      if (!inInteractiveInput && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        this.actions.startNewMission();
      }
      return;
    }

    if (this.ctx.phase === 'playing' && this.ctx.shopOpen) {
      if (e.code === 'Escape' || matchesActionKeyCode(e.code, binds, 'pause')) {
        e.preventDefault();
        this.actions.closeQuartermaster?.();
      }
      return;
    }

    if (e.code === 'Escape' || matchesActionKeyCode(e.code, binds, 'pause')) {
      if (this.ctx.phase === 'playing') {
        e.preventDefault();
        this.actions.pauseGame();
      } else if (this.ctx.phase === 'paused') {
        e.preventDefault();
        this.actions.resumeGame();
      }
      return;
    }

    if (this.ctx.phase !== 'playing') return;

    if (e.code === 'KeyN' && this.ctx.mode === 'holdout' && this.ctx.waveState === 'intermission') {
      this.actions.skipHoldoutIntermission?.();
      return;
    }

    this.ctx.audio.unlock();
    this.ctx.keys.add(e.code);

    if (matchesActionKeyCode(e.code, binds, 'fire')) {
      this.ctx.fireBuffered = true;
    } else if (matchesActionKeyCode(e.code, binds, 'crouch') && !e.repeat) {
      if (this.ctx.proneToggleActive) {
        this.ctx.proneToggleActive = false;
        if ((this.ctx.settings.crouchMode ?? 'hold') === 'toggle') {
          this.ctx.crouchToggleActive = true;
        }
      } else if ((this.ctx.settings.crouchMode ?? 'hold') === 'toggle') {
        this.ctx.crouchToggleActive = !this.ctx.crouchToggleActive;
      }
    } else if (matchesActionKeyCode(e.code, binds, 'prone') && !e.repeat) {
      this.ctx.proneToggleActive = !this.ctx.proneToggleActive;
      if (this.ctx.proneToggleActive) {
        this.ctx.crouchToggleActive = false;
        this.ctx.touchCrouchActive = false;
      }
    } else if (matchesActionKeyCode(e.code, binds, 'jump') && !e.repeat) {
      this.ctx.jumpKeyHeld = true;
      this.ctx.jumpBufferedTimer = MOVEMENT_CONFIG.jumpBufferSec;
    } else if (matchesActionKeyCode(e.code, binds, 'slot1')) {
      this.actions.switchWeapon(0);
    } else if (matchesActionKeyCode(e.code, binds, 'slot2')) {
      this.actions.switchWeapon(1);
    } else if (matchesActionKeyCode(e.code, binds, 'slot3')) {
      this.actions.switchWeapon(2);
    } else if (matchesActionKeyCode(e.code, binds, 'slot4')) {
      this.actions.switchWeapon(3);
    } else if (matchesActionKeyCode(e.code, binds, 'slot5')) {
      this.actions.switchWeapon(4);
    } else if (matchesActionKeyCode(e.code, binds, 'cycleGrenade')) {
      this.actions.cycleGrenadeType();
    } else if (matchesActionKeyCode(e.code, binds, 'throwGrenade') && !e.repeat) {
      if (this.actions.beginGrenadeCook) {
        this.actions.beginGrenadeCook();
      } else {
        this.actions.throwGrenade();
      }
    } else if (matchesActionKeyCode(e.code, binds, 'melee')) {
      this.actions.triggerMeleeStrike();
    } else if (matchesActionKeyCode(e.code, binds, 'reload')) {
      this.actions.startReload();
    } else if (matchesActionKeyCode(e.code, binds, 'interact')) {
      if (this.hudBridge.getInteractionPrompt(this.ctx) !== null) {
        this.actions.tryInteract();
      }
    } else if (matchesActionKeyCode(e.code, binds, 'switchPerspective')) {
      this.ctx.settings.perspective = this.ctx.settings.perspective === 'fps' ? 'tps' : 'fps';
      if (this.ctx.settings.perspective === 'tps') {
        this.ctx.inspectTimer = 0;
      }
      this.hudBridge.pushHudSnapshot(this.ctx);
    } else if (matchesActionKeyCode(e.code, binds, 'fireMode')) {
      this.actions.cycleActiveFireMode();
    } else if (matchesActionKeyCode(e.code, binds, 'inspect')) {
      if (
        this.ctx.settings.perspective === 'fps' &&
        !this.ctx.isReloading &&
        !this.ctx.isAds &&
        !this.ctx.isSprinting &&
        !this.ctx.vaultState
      ) {
        this.ctx.inspectTimer = this.ctx.inspectDuration;
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.ctx.keys.delete(e.code);
    const binds = this.ctx.settings.keybinds;
    if (matchesActionKeyCode(e.code, binds, 'jump')) {
      this.ctx.jumpKeyHeld = false;
    } else if (matchesActionKeyCode(e.code, binds, 'fire')) {
      this.ctx.semiTriggerReleased = true;
    } else if (matchesActionKeyCode(e.code, binds, 'throwGrenade')) {
      this.actions.releaseGrenadeCook?.();
    }
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.ctx.phase !== 'playing' || this.ctx.shopOpen) return;
    if (performance.now() - this.ctx.lastTouchMs < 750) return;
    if (e.target !== this.ctx.renderer.domElement) return;
    this.ctx.audio.unlock();
    if (!this.ctx.pointerLocked) {
      this.actions.requestPointerLockSafe();
    }
    if (e.button === 0) {
      this.ctx.mouseFireHeld = true;
      this.ctx.fireBuffered = true;
      this.ctx.draggingLook = true;
      this.ctx.lastPointerX = e.clientX;
      this.ctx.lastPointerY = e.clientY;
    } else if (e.button === 2) {
      this.ctx.mouseAdsHeld = true;
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (performance.now() - this.ctx.lastTouchMs < 750) return;
    if (e.button === 0) {
      this.ctx.mouseFireHeld = false;
      this.ctx.draggingLook = false;
      this.ctx.semiTriggerReleased = true;
    } else if (e.button === 2) {
      this.ctx.mouseAdsHeld = false;
    }
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.ctx.phase !== 'playing' || this.ctx.shopOpen) return;
    let dx = 0;
    let dy = 0;
    if (this.ctx.pointerLocked) {
      if (this.ctx.ignoreNextPointerMove) {
        this.ctx.ignoreNextPointerMove = false;
        return;
      }
      dx = e.movementX;
      dy = e.movementY;
      // Guard against browser cursor-warp spikes on pointer lock acquisition
      if (Math.abs(dx) > 260 || Math.abs(dy) > 260) return;
      dx = THREE.MathUtils.clamp(dx, -90, 90);
      dy = THREE.MathUtils.clamp(dy, -90, 90);
    } else if (this.ctx.draggingLook) {
      dx = e.clientX - this.ctx.lastPointerX;
      dy = e.clientY - this.ctx.lastPointerY;
      this.ctx.lastPointerX = e.clientX;
      this.ctx.lastPointerY = e.clientY;
    } else {
      return;
    }

    const adsSensScale = this.getAdsSensitivityMultiplier();
    const sens = 0.0021 * this.ctx.settings.sensitivity * adsSensScale;
    const ySign = this.ctx.settings.invertY ? -1 : 1;

    this.ctx.playerYaw -= dx * sens;
    this.ctx.playerPitch = THREE.MathUtils.clamp(
      this.ctx.playerPitch - dy * sens * ySign,
      -1.38,
      1.38,
    );
    if (this.ctx.recoilPitch > 0.002 && dy * ySign > 0) {
      this.ctx.manualRecoilCompPitch = Math.min(
        this.ctx.recoilPitch + 0.05,
        this.ctx.manualRecoilCompPitch + Math.abs(dy * sens),
      );
    }

    this.ctx.swayX = THREE.MathUtils.clamp(this.ctx.swayX - dx * 0.00018, -0.024, 0.024);
    this.ctx.swayY = THREE.MathUtils.clamp(this.ctx.swayY + dy * 0.00018, -0.024, 0.024);
  };

  private onWheel = (e: WheelEvent): void => {
    if (this.ctx.phase !== 'playing' || this.ctx.shopOpen) return;
    const dir = e.deltaY > 0 ? 1 : -1;
    const next =
      (this.ctx.activeSlotIndex + dir + this.ctx.weapons.length) % this.ctx.weapons.length;
    this.actions.switchWeapon(next);
  };

  private onContextMenu = (e: MouseEvent): void => {
    if (this.ctx.phase === 'playing') e.preventDefault();
  };

  private onPointerLockChange = (): void => {
    const nextLocked = this.pipeline.isPointerLockedElement();
    if (nextLocked && !this.ctx.pointerLocked) {
      this.ctx.ignoreNextPointerMove = true;
    }
    this.ctx.pointerLocked = nextLocked;
    this.hudBridge.pushHudSnapshot(this.ctx);
  };

  private onTouchStartGlobal = (): void => {
    this.ctx.lastTouchMs = performance.now();
    this.ctx.touchActive = true;
    this.ctx.audio.unlock();
  };

  private onWindowBlur = (): void => {
    this.ctx.keys.clear();
    this.ctx.jumpKeyHeld = false;
    this.ctx.jumpBufferedTimer = 0;
    this.ctx.mouseFireHeld = false;
    this.ctx.mouseAdsHeld = false;
    this.ctx.touchFireHeld = false;
    this.ctx.virtualMoveX = 0;
    this.ctx.virtualMoveY = 0;
    this.ctx.virtualSprint = false;
    this.ctx.draggingLook = false;
    this.ctx.semiTriggerReleased = true;
    this.ctx.crouchToggleActive = false;
    this.ctx.proneToggleActive = false;
    this.actions.releaseGrenadeCook?.();
    this.ctx.gamepadMoveX = 0;
    this.ctx.gamepadMoveY = 0;
    this.ctx.gamepadSprint = false;
    this.ctx.gamepadFireHeld = false;
    this.ctx.gamepadAdsHeld = false;
    this.ctx.gamepadCrouchHeld = false;
    this.ctx.gamepadProneActive = false;
  };
}

