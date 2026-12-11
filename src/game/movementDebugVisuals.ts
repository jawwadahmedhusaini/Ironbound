import * as THREE from 'three';
import { MOVEMENT_CONFIG } from './movementConfig';
import type { MovementDebugSnapshot } from './types';

const RING_SEGMENTS = 24;

function writeCircleXZ(
  arr: Float32Array,
  offsetFloats: number,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
): number {
  let idx = offsetFloats;
  for (let i = 0; i < RING_SEGMENTS; i++) {
    const a0 = (i / RING_SEGMENTS) * Math.PI * 2;
    const a1 = ((i + 1) / RING_SEGMENTS) * Math.PI * 2;
    arr[idx++] = cx + Math.cos(a0) * radius;
    arr[idx++] = cy;
    arr[idx++] = cz + Math.sin(a0) * radius;
    arr[idx++] = cx + Math.cos(a1) * radius;
    arr[idx++] = cy;
    arr[idx++] = cz + Math.sin(a1) * radius;
  }
  return idx;
}

function writeSegment(
  arr: Float32Array,
  idx: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): number {
  arr[idx++] = ax;
  arr[idx++] = ay;
  arr[idx++] = az;
  arr[idx++] = bx;
  arr[idx++] = by;
  arr[idx++] = bz;
  return idx;
}

/**
 * Zero-allocation 3D wireframe visualizers for Developer Movement Diagnostic Mode ([F6] / ?qaMove=1):
 * - Player collision capsule rings & ribs
 * - Ground probe disc & ground normal
 * - Per-contact points & wall/step/slope/ceiling normals
 * - Target (wish) vs Actual velocity vectors
 */
export class MovementDebugVisuals {
  public readonly root = new THREE.Group();

  // Capsule rings: 4 horizontal rings * 24 segs + 4 vertical ribs
  private readonly capsulePositions = new Float32Array((RING_SEGMENTS * 4 + 4) * 6);
  private readonly capsuleGeo = new THREE.BufferGeometry();
  private readonly capsuleMat = new THREE.LineBasicMaterial({
    color: 0x34d399,
    depthTest: true,
    transparent: true,
    opacity: 0.92,
  });
  private readonly capsuleLines: THREE.LineSegments;

  // Ground normal + probe ring (24 + 1 segs)
  private readonly groundPositions = new Float32Array((RING_SEGMENTS + 1) * 6);
  private readonly groundGeo = new THREE.BufferGeometry();
  private readonly groundMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    depthTest: false,
    transparent: true,
    opacity: 0.95,
  });
  private readonly groundLines: THREE.LineSegments;

  // Contact normals & cross markers (up to 16 contacts, 3 segs per contact = 48 segs)
  private readonly contactPositions = new Float32Array(16 * 3 * 6);
  private readonly contactGeo = new THREE.BufferGeometry();
  private readonly contactMat = new THREE.LineBasicMaterial({
    color: 0xf43f5e,
    depthTest: false,
    transparent: true,
    opacity: 0.95,
  });
  private readonly contactLines: THREE.LineSegments;

  // Target wish velocity (amber) + Actual velocity (emerald)
  private readonly wishPositions = new Float32Array(12);
  private readonly wishGeo = new THREE.BufferGeometry();
  private readonly wishMat = new THREE.LineBasicMaterial({ color: 0xf59e0b, depthTest: false });
  private readonly wishLine: THREE.LineSegments;

  private readonly actualPositions = new Float32Array(12);
  private readonly actualGeo = new THREE.BufferGeometry();
  private readonly actualMat = new THREE.LineBasicMaterial({ color: 0x10b981, depthTest: false });
  private readonly actualLine: THREE.LineSegments;

  constructor(scene: THREE.Scene) {
    this.capsuleGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.capsulePositions, 3),
    );
    this.capsuleLines = new THREE.LineSegments(this.capsuleGeo, this.capsuleMat);
    this.capsuleLines.frustumCulled = false;

    this.groundGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.groundPositions, 3),
    );
    this.groundLines = new THREE.LineSegments(this.groundGeo, this.groundMat);
    this.groundLines.frustumCulled = false;
    this.groundLines.renderOrder = 20;

    this.contactGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.contactPositions, 3),
    );
    this.contactLines = new THREE.LineSegments(this.contactGeo, this.contactMat);
    this.contactLines.frustumCulled = false;
    this.contactLines.renderOrder = 21;

    this.wishGeo.setAttribute('position', new THREE.BufferAttribute(this.wishPositions, 3));
    this.wishLine = new THREE.LineSegments(this.wishGeo, this.wishMat);
    this.wishLine.frustumCulled = false;
    this.wishLine.renderOrder = 22;

    this.actualGeo.setAttribute('position', new THREE.BufferAttribute(this.actualPositions, 3));
    this.actualLine = new THREE.LineSegments(this.actualGeo, this.actualMat);
    this.actualLine.frustumCulled = false;
    this.actualLine.renderOrder = 23;

    this.root.add(
      this.capsuleLines,
      this.groundLines,
      this.contactLines,
      this.wishLine,
      this.actualLine,
    );
    this.root.visible = false;
    scene.add(this.root);
  }

  public update(enabled: boolean, snap: MovementDebugSnapshot): void {
    this.root.visible = enabled;
    if (!enabled) return;

    const r = MOVEMENT_CONFIG.capsuleRadius;
    const h =
      snap.stance === 'prone'
        ? MOVEMENT_CONFIG.proneHeight
        : snap.stance === 'crouch'
          ? MOVEMENT_CONFIG.crouchHeight
          : MOVEMENT_CONFIG.standingHeight;
    const x = snap.posX;
    const y = snap.posY;
    const z = snap.posZ;

    // Color capsule by locomotion state
    if (snap.state === 'slope_slide') {
      this.capsuleMat.color.setHex(0xf59e0b);
    } else if (!snap.grounded) {
      this.capsuleMat.color.setHex(0x38bdf8);
    } else {
      this.capsuleMat.color.setHex(0x34d399);
    }

    let cIdx = 0;
    cIdx = writeCircleXZ(this.capsulePositions, cIdx, x, y + 0.03, z, r);
    cIdx = writeCircleXZ(this.capsulePositions, cIdx, x, y + r, z, r);
    cIdx = writeCircleXZ(this.capsulePositions, cIdx, x, y + Math.max(r, h - r), z, r);
    cIdx = writeCircleXZ(this.capsulePositions, cIdx, x, y + h, z, r * 0.72);
    cIdx = writeSegment(this.capsulePositions, cIdx, x + r, y, z, x + r, y + h - r * 0.3, z);
    cIdx = writeSegment(this.capsulePositions, cIdx, x - r, y, z, x - r, y + h - r * 0.3, z);
    cIdx = writeSegment(this.capsulePositions, cIdx, x, y, z + r, x, y + h - r * 0.3, z + r);
    writeSegment(this.capsulePositions, cIdx, x, y, z - r, x, y + h - r * 0.3, z - r);
    (this.capsuleGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // Ground support disc + ground normal arrow
    let gIdx = writeCircleXZ(this.groundPositions, 0, x, y + 0.018, z, r * 1.18);
    writeSegment(
      this.groundPositions,
      gIdx,
      x,
      y + 0.02,
      z,
      x + snap.groundNormalX * 0.85,
      y + 0.02 + snap.groundNormalY * 0.85,
      z + snap.groundNormalZ * 0.85,
    );
    (this.groundGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // Contacts (cross + outward normal)
    this.contactPositions.fill(0);
    let ctIdx = 0;
    const count = Math.min(16, snap.contactCount);
    for (let i = 0; i < count; i++) {
      const c = snap.contacts[i];
      ctIdx = writeSegment(
        this.contactPositions,
        ctIdx,
        c.pointX,
        c.pointY,
        c.pointZ,
        c.pointX + c.normalX * 0.65,
        c.pointY + c.normalY * 0.65,
        c.pointZ + c.normalZ * 0.65,
      );
      ctIdx = writeSegment(
        this.contactPositions,
        ctIdx,
        c.pointX - 0.09,
        c.pointY,
        c.pointZ,
        c.pointX + 0.09,
        c.pointY,
        c.pointZ,
      );
      ctIdx = writeSegment(
        this.contactPositions,
        ctIdx,
        c.pointX,
        c.pointY - 0.09,
        c.pointZ,
        c.pointX,
        c.pointY + 0.09,
        c.pointZ,
      );
    }
    (this.contactGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // Target wish velocity arrow
    const baseVecY = y + 0.14;
    const wishScale = Math.min(2.6, snap.targetHorizSpeed * 0.35);
    writeSegment(
      this.wishPositions,
      0,
      x,
      baseVecY,
      z,
      x + snap.wishDirX * wishScale,
      baseVecY,
      z + snap.wishDirZ * wishScale,
    );
    (this.wishGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // Actual velocity vector
    writeSegment(
      this.actualPositions,
      0,
      x,
      baseVecY + 0.04,
      z,
      x + snap.velX * 0.35,
      baseVecY + 0.04,
      z + snap.velZ * 0.35,
    );
    (this.actualGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  public dispose(): void {
    this.root.removeFromParent();
    this.capsuleGeo.dispose();
    this.capsuleMat.dispose();
    this.groundGeo.dispose();
    this.groundMat.dispose();
    this.contactGeo.dispose();
    this.contactMat.dispose();
    this.wishGeo.dispose();
    this.wishMat.dispose();
    this.actualGeo.dispose();
    this.actualMat.dispose();
  }
}
