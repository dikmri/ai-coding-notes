import * as THREE from 'three';
import { createAnatomyModel as createBlockout } from './anatomy.generated.ts';
import type { ProceduralModelOptions, ProceduralModelRuntime } from './anatomy.generated.ts';

const CROWN_HEIGHT = 3.4;

/** Unreviewed img2threejs v2.0.1 strict blockout in the gallery's world frame. */
export function createAnatomyModel(options?: ProceduralModelOptions): THREE.Group {
  const native = createBlockout({ textureSize: 256, qualityPriority: 'balanced', ...options });
  const { meshes } = native.userData.sculptRuntime as ProceduralModelRuntime;

  // The template's invisible origin proxy still contaminates bounds; keep only its pivot.
  const origin = meshes.root;
  origin.removeFromParent();
  origin.geometry.dispose();
  (origin.material as THREE.Material).dispose();
  delete meshes.root;

  const extent = new THREE.Box3();
  const soleY = Math.min(extent.setFromObject(meshes['foot-l'], true).min.y,
                         extent.setFromObject(meshes['foot-r'], true).min.y);
  const crownY = extent.setFromObject(meshes.head, true).max.y;
  const scale = CROWN_HEIGHT / (crownY - soleY);
  native.scale.setScalar(scale);
  native.position.y = -soleY * scale;

  const group = new THREE.Group();
  group.name = 'Anatomy · Upstream 8-HU blockout';
  group.userData.anatomyBaseline = {
    source: 'img2threejs v2.0.1', anatomy: 'canon-table', styleHeads: 8,
    generation: 'strict blockout', visualReview: false,
  };
  group.add(native);
  // Sync SkinnedMesh.bindMatrixInverse before callers frame the unrendered model.
  group.updateMatrixWorld(true);
  return group;
}
