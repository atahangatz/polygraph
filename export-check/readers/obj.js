// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Duck Initiative

/**
 * Wavefront OBJ, read the way Blender's importer reads it, into the plain
 * arrays countMesh takes: one mesh per object (`o`), faces as written, a
 * corner normal from each `vn`, one UV map from the `vt`s, a material slot
 * per `usemtl` name in the order the object first uses them.
 *
 * Unreal reads an OBJ differently: it keeps only where the file's normals
 * break (an edge is hard where the normals on either side differ by more than
 * 1e-4) and works the normals out again from the faces; without `vn` every
 * edge is soft. Each object carries those normals as `engineNormals.unreal`.
 *
 * Text in, arrays out. No DOM, no files.
 */

import { cornerNormalsFromFaces } from './normals.js';

const f = Math.fround;

function parseIndex(token, count) {
  if (!token) return -1;
  const value = parseInt(token, 10);
  if (Number.isNaN(value) || value === 0) return -1;
  return value < 0 ? count + value : value - 1;
}

function normalized(x, y, z) {
  const length = Math.sqrt(x * x + y * y + z * z);
  if (!(length > 0)) return [0, 0, 0];
  return [f(x / length), f(y / length), f(z / length)];
}

class ObjectBuilder {
  constructor(name) {
    this.name = name;
    this.faces = [];
    this.materials = [];
    this.material = -1;
    this.smooth = false;
  }

  useMaterial(name) {
    let slot = this.materials.indexOf(name);
    if (slot < 0) {
      slot = this.materials.length;
      this.materials.push(name);
    }
    this.material = slot;
  }
}

/**
 * Returns { objects: [{ name, mesh, notes }], notes } for OBJ text. Each
 * mesh is ready for countMesh. Objects without faces are left out.
 */
export function readObj(text) {
  const positions = [];
  const texCoords = [];
  const normals = [];
  const objects = [];
  const notes = new Set();
  let current = null;
  const object = () => {
    if (!current) {
      current = new ObjectBuilder('Object');
      objects.push(current);
    }
    return current;
  };

  const lines = text.split(/\r?\n/);
  for (let n = 0; n < lines.length; n++) {
    let line = lines[n];
    while (line.endsWith('\\') && n + 1 < lines.length) line = line.slice(0, -1) + ' ' + lines[++n];
    const hash = line.indexOf('#');
    if (hash >= 0) line = line.slice(0, hash);
    const parts = line.trim().split(/\s+/);
    switch (parts[0]) {
      case 'v':
        positions.push(f(parseFloat(parts[1]) || 0), f(parseFloat(parts[2]) || 0), f(parseFloat(parts[3]) || 0));
        break;
      case 'vt':
        texCoords.push(f(parseFloat(parts[1]) || 0), f(parseFloat(parts[2]) || 0));
        break;
      case 'vn':
        normals.push(parseFloat(parts[1]) || 0, parseFloat(parts[2]) || 0, parseFloat(parts[3]) || 0);
        break;
      case 'o':
        current = new ObjectBuilder(parts.slice(1).join(' ') || 'Object');
        objects.push(current);
        break;
      case 'usemtl':
        object().useMaterial(parts.slice(1).join(' '));
        break;
      case 's':
        object().smooth = !(parts[1] === undefined || parts[1] === 'off' || parts[1] === '0');
        break;
      case 'f': {
        const target = object();
        const corners = [];
        let broken = false;
        for (const token of parts.slice(1)) {
          const [v, vt, vn] = token.split('/');
          const vertex = parseIndex(v, positions.length / 3);
          if (vertex < 0 || vertex >= positions.length / 3) {
            broken = true;
            break;
          }
          const uv = parseIndex(vt, texCoords.length / 2);
          const normal = parseIndex(vn, normals.length / 3);
          corners.push({ vertex, uv: uv >= 0 && uv < texCoords.length / 2 ? uv : -1,
            normal: normal >= 0 && normal < normals.length / 3 ? normal : -1 });
        }
        if (broken || corners.length < 3 || new Set(corners.map((corner) => corner.vertex)).size !== corners.length) {
          notes.add('Some faces were skipped: they point at missing vertices, have fewer than three corners or use a vertex twice.');
          break;
        }
        target.faces.push({ corners, material: target.material, smooth: target.smooth });
        break;
      }
      default:
        break;
    }
  }

  const result = [];
  for (const builder of objects) {
    if (!builder.faces.length) continue;
    result.push(buildMesh(builder, positions, texCoords, normals));
  }
  // Unity imports an OBJ as one mesh: every object's faces together, one submesh per material, and its weld
  // joins matching vertices where objects touch. So Unity's count for the file comes from all faces at once.
  let whole = null;
  const filled = objects.filter((builder) => builder.faces.length);
  if (filled.length > 1) {
    const all = new ObjectBuilder('All objects');
    for (const builder of filled) {
      for (const face of builder.faces) {
        if (face.material >= 0) all.useMaterial(builder.materials[face.material]);
        else all.material = -1;
        all.faces.push({ ...face, material: all.material });
      }
    }
    whole = buildMesh(all, positions, texCoords, normals);
  }
  return { objects: result, whole, notes: [...notes] };
}

// Unreal's tolerance when it decides which edges of an imported mesh are hard (UE_KINDA_SMALL_NUMBER).
const UNREAL_HARD_EDGE = 1e-4;

/** Normals as Unreal rebuilds them for an OBJ: smooth across every edge where the file's normals agree. */
function unrealNormals(positions, faceSizes, cornerVerts, fileNormals) {
  const N = fileNormals;
  const joins = N && ((a, b) => Math.abs(N[3 * a] - N[3 * b]) <= UNREAL_HARD_EDGE
    && Math.abs(N[3 * a + 1] - N[3 * b + 1]) <= UNREAL_HARD_EDGE
    && Math.abs(N[3 * a + 2] - N[3 * b + 2]) <= UNREAL_HARD_EDGE);
  const smooth = new Uint8Array(faceSizes.length).fill(1);
  return cornerNormalsFromFaces(positions, faceSizes, cornerVerts, smooth, { joins });
}

function buildMesh(builder, positions, texCoords, normals) {
  const notes = [];
  // The vertices this object uses, in file order.
  const used = new Map();
  const order = [];
  for (const face of builder.faces) for (const corner of face.corners) if (!used.has(corner.vertex)) used.set(corner.vertex, 0);
  for (const vertex of [...used.keys()].sort((a, b) => a - b)) {
    used.set(vertex, order.length);
    order.push(vertex);
  }
  const meshPositions = new Float32Array(order.length * 3);
  order.forEach((vertex, i) => meshPositions.set(positions.slice(3 * vertex, 3 * vertex + 3), 3 * i));

  const faceSizes = Int32Array.from(builder.faces, (face) => face.corners.length);
  const cornerCount = faceSizes.reduce((a, b) => a + b, 0);
  const cornerVerts = new Int32Array(cornerCount);
  const hasUv = builder.faces.some((face) => face.corners.some((corner) => corner.uv >= 0));
  const uv = hasUv ? new Float32Array(cornerCount * 2) : null;
  const hasNormals = builder.faces.every((face) => face.corners.every((corner) => corner.normal >= 0));
  const cornerNormals = new Float32Array(cornerCount * 3);
  let c = 0;
  for (const face of builder.faces) {
    for (const corner of face.corners) {
      cornerVerts[c] = used.get(corner.vertex);
      if (uv && corner.uv >= 0) {
        uv[2 * c] = texCoords[2 * corner.uv];
        uv[2 * c + 1] = texCoords[2 * corner.uv + 1];
      }
      if (hasNormals) {
        const k = 3 * corner.normal;
        cornerNormals.set(normalized(normals[k], normals[k + 1], normals[k + 2]), 3 * c);
      }
      c++;
    }
  }
  if (!hasNormals) {
    notes.push('The file has no normals for this object, so they were worked out from its faces (smooth where it sets smoothing groups). Unity works out missing normals its own way, so its count here is an estimate.');
    const smooth = Uint8Array.from(builder.faces, (face) => (face.smooth ? 1 : 0));
    cornerNormals.set(cornerNormalsFromFaces(meshPositions, faceSizes, cornerVerts, smooth));
  }
  if (!hasUv) notes.push('No UV map, so no UV seams and no tangents.');
  return {
    name: builder.name,
    fileNormals: hasNormals,
    engineNormals: { unreal: unrealNormals(meshPositions, faceSizes, cornerVerts, hasNormals ? cornerNormals : null) },
    mesh: {
      positions: meshPositions,
      faceSizes,
      cornerVerts,
      cornerNormals,
      uvs: uv ? [{ name: 'UVMap', values: uv }] : [],
      activeUv: uv ? 0 : -1,
      tangentUv: uv ? 0 : -1,
      colour: null,
      materialCount: builder.materials.length,
      faceMaterials: Int32Array.from(builder.faces, (face) => Math.max(0, face.material)),
    },
    notes,
  };
}
