// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Duck Initiative

/**
 * Engine vertex counts from corner data: the counting rules of Polygraph 1.1,
 * written again for any JavaScript runtime.
 *
 * An engine splits a vertex wherever the corners that meet there disagree on
 * normal, UV, colour or tangent, so the count is the number of distinct
 * corner combinations. Each target compares a different set of them:
 *
 *   unreal           welds by position, builds tangents, and treats UVs
 *                    less than 1/1024 apart as equal
 *   unity            welds by position, builds tangents, and treats nearly
 *                    equal normals, UVs and tangents as equal
 *   unityNoTangents  the same with Unity's Tangents setting on None or Import
 *   gltf             what Blender's glTF exporter writes: Blender's own
 *                    vertices are kept apart, and each material is its own
 *                    primitive, so a material border doubles its vertices
 *   gltfTangents     the same with tangents exported
 *
 * Everything here is plain arrays in, plain numbers out. No DOM, no files.
 */

// Values closer than these are the same value to an importer.
export const POSITION_STEP = 1e-6;
export const NORMAL_STEP = 1e-4;
export const UV_STEP = 1e-5;
export const TANGENT_STEP = 1e-4;
// Tangents of otherwise equal corners this close are the same tangent.
export const TANGENT_TOLERANCE = 1e-3;
// Unity welds corners at one position whose normals (and tangents, with the
// same handedness) are less than UNITY_ANGLE degrees apart and whose UVs
// differ by less than UNITY_UV_DISTANCE. Measured against Unity 6000.3.
export const UNITY_ANGLE = 2.8;
export const UNITY_UV_DISTANCE = 1e-3;
// Unreal's mesh build welds corners alike in everything else whose UVs are
// within this of each other on both axes (THRESH_UVS_ARE_SAME). Measured
// against Unreal Engine 5.8's Interchange import of OBJ and glTF files.
export const UNREAL_UV_DISTANCE = 1 / 1024;

export const RULES = Object.freeze({
  unreal: Object.freeze({ position: 'value', tangents: true, materials: false, loose: false, nearUv: UNREAL_UV_DISTANCE }),
  unity: Object.freeze({ position: 'value', tangents: true, materials: false, loose: true }),
  unityNoTangents: Object.freeze({ position: 'value', tangents: false, materials: false, loose: true }),
  gltf: Object.freeze({ position: 'index', tangents: false, materials: true, loose: false }),
  gltfTangents: Object.freeze({ position: 'index', tangents: true, materials: true, loose: false }),
});

const TANGENT_LIMIT = Math.fround(TANGENT_TOLERANCE);
const UNITY_COS = Math.cos(UNITY_ANGLE * (Math.PI / 180));
const TWO_16 = 65536;
const TWO_32 = 4294967296;

/** Round half to even, like numpy's rint. Non-finite values become 0, as numpy's nan_to_num leaves them. */
export function rint(x) {
  if (!Number.isFinite(x)) return 0;
  const r = Math.round(x);
  if (r - x === 0.5 && r % 2 !== 0) return r - 1;
  return r;
}

function finite(x) {
  return Number.isFinite(x) ? x : 0;
}

/** Float32 multiply, then round: what numpy does with a float32 array and a float32 step. */
function gridF32(value, scale) {
  return rint(Math.fround(finite(value) * scale));
}

/** Float64 multiply, then round: the same for values Unity's weld has already moved. */
function gridF64(value, scale) {
  return rint(finite(value) * scale);
}

/** Dense ids for keys, in order of first appearance. */
class Ids {
  constructor() {
    this.map = new Map();
  }

  of(key) {
    let id = this.map.get(key);
    if (id === undefined) {
      id = this.map.size;
      this.map.set(key, id);
    }
    return id;
  }
}

/** One id per corner for each distinct combination of two id lists. */
function combine(a, b) {
  const n = a.length;
  const out = new Int32Array(n);
  const ids = new Ids();
  let width = 1;
  for (let i = 0; i < n; i++) if (b[i] >= width) width = b[i] + 1;
  for (let i = 0; i < n; i++) out[i] = ids.of(a[i] * width + b[i]);
  return out;
}

function distinct(ids) {
  return new Set(ids).size;
}

function packTriples(values, scale, wide) {
  const n = values.length / 3;
  const out = new Int32Array(n);
  const ids = new Ids();
  for (let i = 0; i < n; i++) {
    const x = wide ? gridF64(values[3 * i], scale) : gridF32(values[3 * i], scale);
    const y = wide ? gridF64(values[3 * i + 1], scale) : gridF32(values[3 * i + 1], scale);
    const z = wide ? gridF64(values[3 * i + 2], scale) : gridF32(values[3 * i + 2], scale);
    out[i] = ids.of((x + 32768) + (y + 32768) * TWO_16 + (z + 32768) * TWO_32);
  }
  return out;
}

function packTangents(values, signs, scale, wide) {
  const n = signs.length;
  const out = new Int32Array(n);
  const ids = new Ids();
  for (let i = 0; i < n; i++) {
    const x = wide ? gridF64(values[3 * i], scale) : gridF32(values[3 * i], scale);
    const y = wide ? gridF64(values[3 * i + 1], scale) : gridF32(values[3 * i + 1], scale);
    const z = wide ? gridF64(values[3 * i + 2], scale) : gridF32(values[3 * i + 2], scale);
    out[i] = ids.of(`${x},${y},${z},${signs[i] ? 1 : 0}`);
  }
  return out;
}

function packUv(values, scale, wide) {
  const n = values.length / 2;
  const out = new Int32Array(n);
  const ids = new Ids();
  for (let i = 0; i < n; i++) {
    // Polygraph keeps 32 bits of each grid value.
    const u = (wide ? gridF64(values[2 * i], scale) : gridF32(values[2 * i], scale)) % TWO_32;
    const v = (wide ? gridF64(values[2 * i + 1], scale) : gridF32(values[2 * i + 1], scale)) % TWO_32;
    out[i] = ids.of(`${u < 0 ? u + TWO_32 : u},${v < 0 ? v + TWO_32 : v}`);
  }
  return out;
}

function packColour(values) {
  const n = values.length / 4;
  const out = new Int32Array(n);
  const ids = new Ids();
  for (let i = 0; i < n; i++) {
    let key = 0;
    for (let c = 3; c >= 0; c--) {
      // Engines store eight bits per channel.
      const level = Math.min(255, Math.max(0, rint(Math.fround(finite(values[4 * i + c]) * 255))));
      key = key * 256 + level;
    }
    out[i] = ids.of(key);
  }
  return out;
}

function positionIds(positions, cornerVerts) {
  const count = positions.length / 3;
  const perVertex = new Int32Array(count);
  const ids = new Ids();
  for (let v = 0; v < count; v++) {
    const x = rint(finite(positions[3 * v]) / POSITION_STEP);
    const y = rint(finite(positions[3 * v + 1]) / POSITION_STEP);
    const z = rint(finite(positions[3 * v + 2]) / POSITION_STEP);
    perVertex[v] = ids.of(`${x},${y},${z}`);
  }
  const out = new Int32Array(cornerVerts.length);
  for (let c = 0; c < cornerVerts.length; c++) out[c] = perVertex[cornerVerts[c]];
  return out;
}

/** Corners grouped by id, each group in corner order. */
function groupsOf(ids) {
  const groups = new Map();
  for (let i = 0; i < ids.length; i++) {
    const list = groups.get(ids[i]);
    if (list === undefined) groups.set(ids[i], [i]);
    else list.push(i);
  }
  return groups;
}

/**
 * Tangents with the ones close to the first of their kind in their group made
 * equal to it. A group is the corners alike in everything but the tangent.
 * Each round takes the first corner of each group not settled yet and settles
 * every corner of its group within TANGENT_TOLERANCE of it.
 */
function settleTangents(alike, tangents, signs, rounds = 8) {
  const out = Float32Array.from(tangents);
  for (const members of groupsOf(alike).values()) {
    let waiting = members;
    for (let round = 0; round < rounds && waiting.length; round++) {
      const leader = waiting[0];
      const lx = out[3 * leader], ly = out[3 * leader + 1], lz = out[3 * leader + 2];
      const next = [];
      for (const c of waiting) {
        const dx = Math.abs(Math.fround(out[3 * c] - lx));
        const dy = Math.abs(Math.fround(out[3 * c + 1] - ly));
        const dz = Math.abs(Math.fround(out[3 * c + 2] - lz));
        // numpy's max propagates NaN, and NaN is never close.
        const close = !(Number.isNaN(dx) || Number.isNaN(dy) || Number.isNaN(dz))
          && Math.max(dx, dy, dz) <= TANGENT_LIMIT && signs[c] === signs[leader];
        if (close) {
          out[3 * c] = lx;
          out[3 * c + 1] = ly;
          out[3 * c + 2] = lz;
        } else {
          next.push(c);
        }
      }
      waiting = next;
    }
  }
  return out;
}

/**
 * Normals, UVs (and tangents) with the corners close to the first of their
 * group made equal to it, as Unity's importer welds them. Values come back as
 * float64, as Polygraph has them at this point.
 */
function settleCorners(group, normals, uvs, cosLimit, uvLimit, tangents, tangentCos, rounds = 32) {
  const n = Float64Array.from(normals, finite);
  const u = uvs.map((values) => Float64Array.from(values, finite));
  const t = tangents ? Float64Array.from(tangents, finite) : null;
  for (const members of groupsOf(group).values()) {
    let waiting = members;
    for (let round = 0; round < rounds && waiting.length; round++) {
      const leader = waiting[0];
      const next = [];
      for (const c of waiting) {
        let close = c === leader;
        if (!close) {
          close = n[3 * c] * n[3 * leader] + n[3 * c + 1] * n[3 * leader + 1] + n[3 * c + 2] * n[3 * leader + 2]
            >= cosLimit;
          for (let k = 0; close && k < u.length; k++) {
            const values = u[k];
            close = Math.max(Math.abs(values[2 * c] - values[2 * leader]),
              Math.abs(values[2 * c + 1] - values[2 * leader + 1])) <= uvLimit;
          }
          if (close && t) {
            close = t[3 * c] * t[3 * leader] + t[3 * c + 1] * t[3 * leader + 1] + t[3 * c + 2] * t[3 * leader + 2]
              >= tangentCos;
          }
        }
        if (close) {
          if (c !== leader) {
            for (let k = 0; k < 3; k++) n[3 * c + k] = n[3 * leader + k];
            for (const values of u) {
              values[2 * c] = values[2 * leader];
              values[2 * c + 1] = values[2 * leader + 1];
            }
            if (t) for (let k = 0; k < 3; k++) t[3 * c + k] = t[3 * leader + k];
          }
        } else {
          next.push(c);
        }
      }
      waiting = next;
    }
  }
  return { normals: n, uvs: u, tangents: t };
}

/**
 * Per-corner ids for every attribute an engine compares.
 *
 * `corners` holds the arrays counted:
 *   cornerVerts     Int32Array, the vertex of each corner
 *   positions       Float32Array, x y z per vertex
 *   cornerNormals   Float32Array, x y z per corner
 *   uvs             [{name, values: Float32Array, u v per corner}]
 *   tangentUv       index of the UV map tangents are built from (-1: none)
 *   colour          Float32Array r g b a per corner, or null
 *   cornerMaterials Int32Array, material per corner, or null (one material)
 *   tangents        Float32Array x y z per corner, or null
 *   signs           Float32Array, the bitangent sign per corner, or null
 *   exact           false when tangents were wanted but could not be built
 */
export class Layers {
  constructor(corners, ruleNames = Object.keys(RULES)) {
    const chosen = ruleNames.map((name) => RULES[name]);
    this.corners = corners.cornerVerts ? corners.cornerVerts.length : 0;
    this.uvNames = (corners.uvs || []).map((uv) => uv.name);
    this.tangentUv = corners.tangentUv ?? -1;
    this.exact = corners.exact ?? true;
    this.position = this.vertex = this.normal = this.colour = this.tangent = this.material = null;
    this.uvs = [];
    this.normalValues = null;
    this.uvValues = [];
    this.tangentValues = this.signs = null;
    this.welded = new Map();
    if (!this.corners) return;
    if (chosen.some((rule) => rule.loose)) this.normalValues = corners.cornerNormals;
    const nearUv = chosen.some((rule) => rule.nearUv);
    if (this.normalValues || nearUv) this.uvValues = corners.uvs.map((uv) => uv.values);
    this.vertex = Int32Array.from(corners.cornerVerts);
    if (chosen.some((rule) => rule.position === 'value')) {
      this.position = positionIds(corners.positions, corners.cornerVerts);
    }
    this.normal = packTriples(corners.cornerNormals, Math.fround(1 / NORMAL_STEP), false);
    for (const uv of corners.uvs) this.uvs.push(packUv(uv.values, Math.fround(1 / UV_STEP), false));
    if (corners.colour) this.colour = packColour(corners.colour);
    if (corners.cornerMaterials && chosen.some((rule) => rule.materials)) {
      this.material = Int32Array.from(corners.cornerMaterials);
    }
    if (corners.tangents && chosen.some((rule) => rule.tangents)) {
      const signs = Uint8Array.from(corners.signs, (sign) => (sign > 0 ? 1 : 0));
      const tangents = settleTangents(this.alike(), corners.tangents, signs);
      this.tangent = packTangents(tangents, signs, Math.fround(1 / TANGENT_STEP), false);
      if (this.normalValues || nearUv) {
        this.tangentValues = tangents;
        this.signs = signs;
      }
    }
  }

  /** An id per corner for everything an engine compares apart from the tangent. */
  alike() {
    let key = this.position ?? this.vertex;
    for (const layer of [this.normal, ...this.uvs, this.colour]) {
      if (layer) key = combine(key, layer);
    }
    return key;
  }

  /** These layers as the importer of `name` compares them. */
  forRule(name) {
    const rule = RULES[name];
    if (!(this.corners && this.position)) return this;
    const unity = rule.loose && this.normalValues;
    const unreal = rule.nearUv && this.uvValues.length;
    if (!(unity || unreal)) return this;
    let welded = this.welded.get(name);
    if (!welded) {
      welded = unity ? this.weld(rule) : this.weldUvs(rule);
      this.welded.set(name, welded);
    }
    return welded;
  }

  /**
   * Unreal's weld: corners alike in position, normal and colour (and tangent
   * sign) whose UVs are all within rule.nearUv of the first of their kind on
   * both axes, and whose tangents are within TANGENT_TOLERANCE of it, take
   * its UVs and tangent. Corners are taken in order, as Unreal's mesh build
   * takes them, so each joins the first vertex it matches.
   */
  weldUvs(rule) {
    const welded = Object.create(Layers.prototype);
    Object.assign(welded, this);
    welded.welded = new Map();
    const limit = Math.fround(rule.nearUv);
    const tangents = rule.tangents && this.tangentValues ? Float32Array.from(this.tangentValues) : null;
    const uvs = this.uvValues.map((values) => Float32Array.from(values));
    let group = combine(this.position, this.normal);
    if (this.colour) group = combine(group, this.colour);
    if (tangents) group = combine(group, this.signs);
    let moved = false;
    for (const members of groupsOf(group).values()) {
      let waiting = members;
      while (waiting.length > 1) {
        const leader = waiting[0];
        const next = [];
        for (let m = 1; m < waiting.length; m++) {
          const c = waiting[m];
          let close = true;
          for (let k = 0; close && k < uvs.length; k++) {
            const values = uvs[k];
            close = Math.abs(values[2 * c] - values[2 * leader]) <= limit
              && Math.abs(values[2 * c + 1] - values[2 * leader + 1]) <= limit;
          }
          for (let k = 0; close && tangents && k < 3; k++) {
            close = Math.abs(Math.fround(tangents[3 * c + k] - tangents[3 * leader + k])) <= TANGENT_LIMIT;
          }
          if (!close) {
            next.push(c);
            continue;
          }
          for (const values of uvs) {
            moved = moved || values[2 * c] !== values[2 * leader] || values[2 * c + 1] !== values[2 * leader + 1];
            values[2 * c] = values[2 * leader];
            values[2 * c + 1] = values[2 * leader + 1];
          }
          for (let k = 0; tangents && k < 3; k++) {
            moved = moved || tangents[3 * c + k] !== tangents[3 * leader + k];
            tangents[3 * c + k] = tangents[3 * leader + k];
          }
        }
        waiting = next;
      }
    }
    if (!moved) return welded;
    welded.uvs = uvs.map((values) => packUv(values, Math.fround(1 / UV_STEP), false));
    if (tangents) welded.tangent = packTangents(tangents, this.signs, Math.fround(1 / TANGENT_STEP), false);
    return welded;
  }

  weld(rule) {
    const welded = Object.create(Layers.prototype);
    Object.assign(welded, this);
    welded.welded = new Map();
    let group = this.position;
    const tangents = rule.tangents ? this.tangentValues : null;
    if (this.colour) group = combine(group, this.colour);
    if (tangents) group = combine(group, this.signs);
    const settled = settleCorners(group, this.normalValues, this.uvValues, UNITY_COS, UNITY_UV_DISTANCE,
      tangents, UNITY_COS);
    welded.normal = packTriples(settled.normals, Math.fround(1 / NORMAL_STEP), true);
    welded.uvs = settled.uvs.map((values) => packUv(values, Math.fround(1 / UV_STEP), true));
    if (tangents) welded.tangent = packTangents(settled.tangents, this.signs, Math.fround(1 / TANGENT_STEP), true);
    return welded;
  }
}

/**
 * Distinct corner combinations for a choice of attributes. `skipUv` leaves
 * one UV map out, by index.
 */
export function count(layers, { position = 'value', normals = true, uvs = true, colour = true, tangents = true,
  materials = false, skipUv = null } = {}) {
  if (!layers.corners) return 0;
  const chosen = [];
  if (normals) chosen.push(layers.normal);
  if (uvs) layers.uvs.forEach((uv, index) => { if (index !== skipUv) chosen.push(uv); });
  if (colour) chosen.push(layers.colour);
  if (tangents && uvs && skipUv !== layers.tangentUv) chosen.push(layers.tangent);
  if (materials) chosen.push(layers.material);
  let key = position === 'value' ? layers.position : layers.vertex;
  for (const layer of chosen) if (layer) key = combine(key, layer);
  return distinct(key);
}

export function targetCount(layers, target) {
  const rule = RULES[target];
  return count(layers.forRule(target), { position: rule.position, tangents: rule.tangents,
    materials: rule.materials });
}

function countWith(layers, position, chosen) {
  if (!layers.corners) return 0;
  const parts = [];
  if (chosen.normals) parts.push(layers.normal);
  parts.push(...layers.uvs.slice(0, chosen.uvs));
  if (chosen.colour) parts.push(layers.colour);
  if (chosen.tangents && layers.tangentUv < chosen.uvs) parts.push(layers.tangent);
  if (chosen.materials) parts.push(layers.material);
  let key = position === 'value' ? layers.position : layers.vertex;
  for (const part of parts) if (part) key = combine(key, part);
  return distinct(key);
}

/**
 * The vertices each cause adds, as [cause, added] pairs with added > 0.
 * Causes are "UV:<map name>", "COLOUR", "NORMALS", "TANGENTS", "MATERIALS".
 *
 * Causes overlap: a corner split by a seam and a hard edge at once is one
 * split. So each cause is priced by what it adds on top of the ones before
 * it, in the order an artist meets them, and the prices add up to the
 * vertices beyond the mesh's own.
 */
export function explain(layers, target) {
  const rule = RULES[target];
  const counted = layers.forRule(target);
  const position = rule.position;
  const total = count(counted, { position, tangents: rule.tangents, materials: rule.materials });
  const steps = counted.uvNames.map((name, index) => ['UV:' + name, { uvs: index + 1 }]);
  if (counted.colour) steps.push(['COLOUR', { colour: true }]);
  steps.push(['NORMALS', { normals: true }]);
  if (rule.tangents && counted.tangent) steps.push(['TANGENTS', { tangents: true }]);
  if (rule.materials && counted.material) steps.push(['MATERIALS', { materials: true }]);
  const chosen = { uvs: 0, colour: false, normals: false, tangents: false, materials: false };
  let before = countWith(counted, position, chosen);
  const added = [];
  for (const [cause, change] of steps) {
    Object.assign(chosen, change);
    const after = countWith(counted, position, chosen);
    if (after - before > 0) added.push([cause, after - before]);
    before = after;
  }
  return { total, added };
}
