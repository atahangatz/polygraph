// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Duck Initiative

/**
 * From a mesh as a file holds it to engine vertex counts.
 *
 * Engines split n-gons into triangles and build tangents with MikkTSpace
 * before they compare corners, so the count needs the same: faces of more
 * than four corners are split the way Blender splits them, every corner
 * keeps its own normal, UVs, colour and material, and the tangents come from
 * the split copy. Then the counting rules of count.js take over.
 *
 * A mesh is plain arrays:
 *   positions      Float32Array, x y z per vertex
 *   faceSizes      Int32Array, corners per face (3 or more)
 *   cornerVerts    Int32Array, the vertex of each corner, face after face
 *   cornerNormals  Float32Array, x y z per corner
 *   uvs            [{name, values: Float32Array, u v per corner}], may be empty
 *   activeUv       index of the UV map tangents are built from (default: tangentUv, then 0)
 *   tangentUv      index of the UV map the engine renders with (default 0)
 *   colour         Float32Array r g b a per corner, or null
 *   materialCount  material slots (0 or 1: materials don't split anything)
 *   faceMaterials  Int32Array, slot per face, or null (all on the first)
 *   tangents       optional Float32Array x y z per corner, with
 *   signs          Float32Array, +1 or -1 per corner: tangents the file
 *                  already carries (glTF's TANGENT), used as they are
 */

import { Layers, RULES, explain } from './count.js';
import { mikktspace } from './tangents.js';
import { triangulateFace } from './polyfill.js';

export function faceStarts(faceSizes) {
  const starts = new Int32Array(faceSizes.length + 1);
  for (let i = 0; i < faceSizes.length; i++) starts[i + 1] = starts[i] + faceSizes[i];
  return starts;
}

/** Throws a readable error when the arrays don't describe a mesh. */
export function checkMesh(mesh) {
  const fail = (message) => {
    throw new Error(`Not a usable mesh: ${message}.`);
  };
  if (!mesh.positions || mesh.positions.length % 3) fail('positions must be x y z per vertex');
  const vertices = mesh.positions.length / 3;
  if (!mesh.faceSizes || !mesh.cornerVerts) fail('faces are missing');
  let corners = 0;
  for (const size of mesh.faceSizes) {
    if (!(size >= 3)) fail('a face has fewer than three corners');
    corners += size;
  }
  if (corners !== mesh.cornerVerts.length) fail('face sizes and corners disagree');
  for (const v of mesh.cornerVerts) if (!(v >= 0 && v < vertices)) fail('a corner points at a missing vertex');
  if (!mesh.cornerNormals || mesh.cornerNormals.length !== corners * 3) fail('normals must be x y z per corner');
  for (const uv of mesh.uvs || []) if (uv.values.length !== corners * 2) fail(`UV map "${uv.name}" must be u v per corner`);
  if (mesh.colour && mesh.colour.length !== corners * 4) fail('colours must be r g b a per corner');
  if (mesh.faceMaterials && mesh.faceMaterials.length !== mesh.faceSizes.length) fail('materials must be one per face');
  if (mesh.tangents && (mesh.tangents.length !== corners * 3 || !mesh.signs || mesh.signs.length !== corners)) {
    fail('tangents must be x y z per corner, with a sign per corner');
  }
  return { vertices, corners, faces: mesh.faceSizes.length };
}

/**
 * The mesh with every face of more than four corners split into triangles,
 * as Blender's bmesh.ops.triangulate leaves it: each split face keeps its
 * place holding its last triangle, and the other triangles follow all the
 * faces, n-gon after n-gon. `source` maps each corner of the copy to the
 * corner it came from.
 *
 * `projection: 'xy'` splits n-gons as Polygraph 1.0 and 1.1 do today (they
 * read the copy without face normals, so every n-gon is projected onto the
 * XY plane). It exists to check this code against those versions; the
 * default, `'face'`, projects along each face's own normal.
 */
export function splitNgons(mesh, { projection = 'face' } = {}) {
  const sizes = mesh.faceSizes;
  const starts = faceStarts(sizes);
  const faceSizes = [];
  const source = [];
  const sourceFace = [];
  const later = [];
  const point = (corner) => {
    const v = 3 * mesh.cornerVerts[corner];
    return [mesh.positions[v], mesh.positions[v + 1], mesh.positions[v + 2]];
  };
  for (let face = 0; face < sizes.length; face++) {
    const start = starts[face];
    const size = sizes[face];
    if (size <= 4) {
      faceSizes.push(size);
      for (let c = 0; c < size; c++) {
        source.push(start + c);
        sourceFace.push(face);
      }
      continue;
    }
    const points = [];
    for (let c = 0; c < size; c++) points.push(point(start + c));
    const tris = projection === 'xy' ? triangulateFace(points, [0, 0, 0]) : triangulateFace(points);
    const last = tris[tris.length - 1];
    faceSizes.push(3);
    for (const c of last) {
      source.push(start + c);
      sourceFace.push(face);
    }
    for (let t = 0; t < tris.length - 1; t++) later.push([face, start, tris[t]]);
  }
  for (const [face, start, tri] of later) {
    faceSizes.push(3);
    for (const c of tri) {
      source.push(start + c);
      sourceFace.push(face);
    }
  }
  return { faceSizes: Int32Array.from(faceSizes), source: Int32Array.from(source), sourceFace: Int32Array.from(sourceFace) };
}

function carry(values, width, source) {
  if (!values) return null;
  const out = new (values.constructor)(source.length * width);
  for (let i = 0; i < source.length; i++) {
    for (let k = 0; k < width; k++) out[width * i + k] = values[width * source[i] + k];
  }
  return out;
}

function cornerMaterials(mesh, faceOfCorner) {
  const slots = mesh.materialCount || 0;
  if (slots <= 1) return null;
  const out = new Int32Array(faceOfCorner.length);
  for (let i = 0; i < faceOfCorner.length; i++) {
    const slot = mesh.faceMaterials ? mesh.faceMaterials[faceOfCorner[i]] : 0;
    out[i] = Math.min(slots - 1, Math.max(0, slot));
  }
  return out;
}

function facesOfCorners(faceSizes) {
  const out = new Int32Array(faceSizes.reduce((a, b) => a + b, 0));
  let c = 0;
  for (let face = 0; face < faceSizes.length; face++) for (let k = 0; k < faceSizes[face]; k++) out[c++] = face;
  return out;
}

function uvIndex(mesh) {
  const count = (mesh.uvs || []).length;
  for (const index of [mesh.activeUv, mesh.tangentUv, 0]) if (Number.isInteger(index) && index >= 0 && index < count) return index;
  return -1;
}

/**
 * The corner arrays the counting rules compare: what Polygraph 1.1's
 * engine.extract gives, worked out here. With UV maps, that is the split
 * copy with MikkTSpace tangents; without, the mesh as it is.
 */
export function cornersForCounting(mesh, { projection = 'face' } = {}) {
  checkMesh(mesh);
  const uvs = mesh.uvs || [];
  const tangentUv = Number.isInteger(mesh.tangentUv) ? mesh.tangentUv : (uvs.length ? 0 : -1);
  const base = {
    positions: mesh.positions,
    uvs,
    tangentUv,
    exact: true,
  };
  const uv = uvIndex(mesh);
  if (uv < 0 || mesh.tangents) {
    return {
      ...base,
      faceSizes: mesh.faceSizes,
      cornerVerts: mesh.cornerVerts,
      cornerNormals: mesh.cornerNormals,
      colour: mesh.colour || null,
      cornerMaterials: cornerMaterials(mesh, facesOfCorners(mesh.faceSizes)),
      tangents: uv < 0 ? null : mesh.tangents,
      signs: uv < 0 ? null : mesh.signs,
    };
  }
  const split = splitNgons(mesh, { projection });
  const { source } = split;
  const counted = {
    ...base,
    faceSizes: split.faceSizes,
    cornerVerts: carry(mesh.cornerVerts, 1, source),
    cornerNormals: carry(mesh.cornerNormals, 3, source),
    uvs: uvs.map((layer) => ({ name: layer.name, values: carry(layer.values, 2, source) })),
    colour: carry(mesh.colour, 4, source),
    cornerMaterials: cornerMaterials(mesh, split.sourceFace),
  };
  const starts = faceStarts(counted.faceSizes);
  const P = counted.positions;
  const V = counted.cornerVerts;
  const N = counted.cornerNormals;
  const T = counted.uvs[uv].values;
  const result = mikktspace({
    faceCount: counted.faceSizes.length,
    faceSize: (face) => counted.faceSizes[face],
    position: (face, vert) => {
      const v = 3 * V[starts[face] + vert];
      return [P[v], P[v + 1], P[v + 2]];
    },
    normal: (face, vert) => {
      const c = 3 * (starts[face] + vert);
      return [N[c], N[c + 1], N[c + 2]];
    },
    texCoord: (face, vert) => {
      const c = 2 * (starts[face] + vert);
      return [T[c], T[c + 1], 1];
    },
  });
  counted.tangents = result.tangents;
  counted.signs = result.signs;
  return counted;
}

/**
 * Everything the export check shows for one mesh:
 *   faces, corners, triangles, blenderVertices (the vertices Blender lists)
 *   targets[rule] = { vertices, added: [[cause, vertices], ...] }
 * for each rule of count.js (unreal, unity, unityNoTangents, gltf, gltfTangents).
 *
 * `engineNormals[rule]`, when a reader gives one, is the normal per corner that
 * engine works out for itself from the file (Unreal does for OBJ); that rule is
 * counted with those normals in place of the file's.
 */
export function countMesh(mesh, { rules = Object.keys(RULES), projection = 'face', engineNormals = {} } = {}) {
  const { vertices, corners, faces } = checkMesh(mesh);
  let triangles = 0;
  for (const size of mesh.faceSizes) triangles += size - 2;
  const own = rules.filter((rule) => !engineNormals[rule]);
  const groups = own.length ? [[own, mesh]] : [];
  for (const rule of rules) {
    if (engineNormals[rule]) groups.push([[rule], { ...mesh, cornerNormals: engineNormals[rule] }]);
  }
  const found = {};
  let exact = true;
  for (const [group, source] of groups) {
    const layers = new Layers(cornersForCounting(source, { projection }), group);
    exact = exact && layers.exact;
    for (const rule of group) {
      const { total, added } = explain(layers, rule);
      found[rule] = { vertices: total, added };
    }
  }
  const targets = Object.fromEntries(rules.map((rule) => [rule, found[rule]]));
  return { faces, corners, triangles, blenderVertices: vertices, exact, targets };
}
