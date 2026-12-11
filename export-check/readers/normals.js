// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Duck Initiative

/**
 * Corner normals for a mesh whose file has none, worked out as Blender does:
 * a flat face gives its corners the face normal; a smooth face gives each
 * corner the normal of its fan, the smooth faces around that vertex joined
 * by edges no other face shares, each face weighted by its angle there.
 */

const f = Math.fround;

const sub = (a, b) => [f(a[0] - b[0]), f(a[1] - b[1]), f(a[2] - b[2])];
const cross = (a, b) => [f(f(a[1] * b[2]) - f(a[2] * b[1])), f(f(a[2] * b[0]) - f(a[0] * b[2])), f(f(a[0] * b[1]) - f(a[1] * b[0]))];
const dot = (a, b) => f(f(f(a[0] * b[0]) + f(a[1] * b[1])) + f(a[2] * b[2]));

function normalize(a) {
  const d = dot(a, a);
  if (!(d > f(1e-35))) return [0, 0, 0];
  const scale = f(1 / f(Math.sqrt(d)));
  return [f(a[0] * scale), f(a[1] * scale), f(a[2] * scale)];
}

/** Blender's face normal: two edges for a triangle, the diagonals for a quad, Newell's method beyond. */
export function faceNormal(points) {
  if (points.length === 3) return normalize(cross(sub(points[0], points[1]), sub(points[1], points[2])));
  if (points.length === 4) return normalize(cross(sub(points[0], points[2]), sub(points[1], points[3])));
  let n = [0, 0, 0];
  let prev = points[points.length - 1];
  for (const curr of points) {
    n = [
      f(n[0] + f(f(prev[1] - curr[1]) * f(prev[2] + curr[2]))),
      f(n[1] + f(f(prev[2] - curr[2]) * f(prev[0] + curr[0]))),
      f(n[2] + f(f(prev[0] - curr[0]) * f(prev[1] + curr[1]))),
    ];
    prev = curr;
  }
  return normalize(n);
}

function angle(a, b) {
  const d = Math.max(-1, Math.min(1, dot(normalize(a), normalize(b))));
  return f(Math.acos(d));
}

/**
 * `smooth` is one flag per face. `joins(a, b)`, when given, decides for two corners of one vertex on either side
 * of a shared edge whether they share a normal (both faces must still be smooth); by default they do.
 * `weighting` is 'angle' (Blender) or 'none' (each face counts once).
 */
export function cornerNormalsFromFaces(positions, faceSizes, cornerVerts, smooth, { joins = null, weighting = 'angle' } = {}) {
  const corners = cornerVerts.length;
  const out = new Float32Array(corners * 3);
  const point = (v) => [positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]];
  const starts = new Int32Array(faceSizes.length + 1);
  for (let i = 0; i < faceSizes.length; i++) starts[i + 1] = starts[i] + faceSizes[i];
  const faceOf = new Int32Array(corners);
  const normals = [];
  const weights = new Float32Array(corners);
  for (let face = 0; face < faceSizes.length; face++) {
    const points = [];
    for (let c = starts[face]; c < starts[face + 1]; c++) {
      faceOf[c] = face;
      points.push(point(cornerVerts[c]));
    }
    normals.push(faceNormal(points));
    const size = points.length;
    for (let k = 0; k < size; k++) {
      const here = points[k];
      weights[starts[face] + k] = weighting === 'angle' ? angle(sub(points[(k + size - 1) % size], here), sub(points[(k + 1) % size], here)) : 1;
    }
  }
  // Edges and the corners on them, to find which smooth faces meet across a shared edge.
  const edges = new Map();
  for (let face = 0; face < faceSizes.length; face++) {
    const size = faceSizes[face];
    for (let k = 0; k < size; k++) {
      const a = cornerVerts[starts[face] + k];
      const b = cornerVerts[starts[face] + ((k + 1) % size)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (!edges.has(key)) edges.set(key, []);
      edges.get(key).push(face);
    }
  }
  const parent = Int32Array.from({ length: corners }, (_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const cornerAt = (face, vertex) => {
    for (let c = starts[face]; c < starts[face + 1]; c++) if (cornerVerts[c] === vertex) return c;
    return -1;
  };
  for (const [key, faces] of edges) {
    if (faces.length !== 2 || !smooth[faces[0]] || !smooth[faces[1]]) continue;
    for (const vertex of key.split(',').map(Number)) {
      const a = cornerAt(faces[0], vertex);
      const b = cornerAt(faces[1], vertex);
      if (a >= 0 && b >= 0 && (!joins || joins(a, b))) parent[find(a)] = find(b);
    }
  }
  const sums = new Map();
  for (let c = 0; c < corners; c++) {
    if (!smooth[faceOf[c]]) continue;
    const root = find(c);
    const n = normals[faceOf[c]];
    const sum = sums.get(root) || [0, 0, 0];
    sums.set(root, [f(sum[0] + f(n[0] * weights[c])), f(sum[1] + f(n[1] * weights[c])), f(sum[2] + f(n[2] * weights[c]))]);
  }
  for (let c = 0; c < corners; c++) {
    const n = smooth[faceOf[c]] ? normalize(sums.get(find(c))) : normals[faceOf[c]];
    out.set(n, 3 * c);
  }
  return out;
}
