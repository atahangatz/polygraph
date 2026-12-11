// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Duck Initiative

/**
 * glTF 2.0 (.glb, or .gltf with its buffers), read the way Blender's
 * importer reads it, into the plain arrays countMesh takes: one mesh per
 * glTF mesh, its primitives one after another, each primitive's vertices
 * kept apart, a material slot per primitive material.
 *
 * Bytes in, arrays out. No DOM, no fetch: buffers a .gltf names by URI are
 * passed in by the caller.
 */

const f = Math.fround;

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const TYPES = {
  5120: [Int8Array, 1, 127],
  5121: [Uint8Array, 1, 255],
  5122: [Int16Array, 2, 32767],
  5123: [Uint16Array, 2, 65535],
  5125: [Uint32Array, 4, 4294967295],
  5126: [Float32Array, 4, 1],
};
const COMPRESSION = {
  KHR_draco_mesh_compression: 'Draco',
  EXT_meshopt_compression: 'meshopt',
  KHR_meshopt_compression: 'meshopt',
};

export class GltfError extends Error {}

function decodeBase64(data) {
  if (typeof atob === 'function') {
    const text = atob(data);
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(data, 'base64'));
}

/** Splits a .glb into its JSON and binary chunk. */
export function parseGlb(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.getUint32(0, true) !== 0x46546c67) throw new GltfError('Not a .glb file.');
  if (data.getUint32(4, true) !== 2) throw new GltfError('Only glTF 2.0 files can be checked.');
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset + 8 <= bytes.byteLength) {
    const length = data.getUint32(offset, true);
    const type = data.getUint32(offset + 4, true);
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    else if (type === 0x004e4942 && !bin) bin = chunk;
    offset += 8 + length + ((4 - (length % 4)) % 4);
  }
  if (!json) throw new GltfError('The .glb has no JSON chunk.');
  return { json, bin };
}

function bufferBytes(gltf, index, bin, resources) {
  const buffer = gltf.buffers[index];
  if (!buffer.uri) {
    if (!bin) throw new GltfError('A buffer is missing from the file.');
    return bin;
  }
  if (buffer.uri.startsWith('data:')) return decodeBase64(buffer.uri.slice(buffer.uri.indexOf(',') + 1));
  const name = decodeURIComponent(buffer.uri.split('/').pop());
  const found = resources && (resources[buffer.uri] || resources[name]);
  if (!found) throw new GltfError(`The file needs "${name}" next to it. Drop both files together.`);
  return found instanceof Uint8Array ? found : new Uint8Array(found);
}

/** An accessor as numbers: { count, width, values (Float64Array, normalized where the accessor says so) }. */
function readAccessor(gltf, index, buffers) {
  const accessor = gltf.accessors[index];
  const width = COMPONENTS[accessor.type];
  const [Type, size, max] = TYPES[accessor.componentType] || [];
  if (!Type) throw new GltfError('An accessor has an unknown component type.');
  const count = accessor.count;
  const values = new Float64Array(count * width);
  const scale = accessor.normalized ? max : 1;
  const read = (view, offset, stride, target, entries) => {
    const bytes = buffers(view.buffer);
    const base = (view.byteOffset || 0) + offset;
    const data = new DataView(bytes.buffer, bytes.byteOffset + base);
    const getter = {
      5120: (o) => data.getInt8(o), 5121: (o) => data.getUint8(o), 5122: (o) => data.getInt16(o, true),
      5123: (o) => data.getUint16(o, true), 5125: (o) => data.getUint32(o, true), 5126: (o) => data.getFloat32(o, true),
    }[accessor.componentType];
    for (let i = 0; i < entries; i++) {
      for (let k = 0; k < width; k++) {
        let value = getter(i * stride + k * size);
        if (accessor.normalized) value = accessor.componentType === 5120 || accessor.componentType === 5122
          ? Math.max(value / scale, -1) : value / scale;
        target(i, k, value);
      }
    }
  };
  if (accessor.bufferView !== undefined) {
    const view = gltf.bufferViews[accessor.bufferView];
    const stride = view.byteStride || size * width;
    read(view, accessor.byteOffset || 0, stride, (i, k, v) => { values[i * width + k] = v; }, count);
  }
  if (accessor.sparse) {
    const { count: changed, indices, values: replacements } = accessor.sparse;
    const at = new Float64Array(changed);
    const indexView = gltf.bufferViews[indices.bufferView];
    const indexType = TYPES[indices.componentType];
    const indexBytes = buffers(indexView.buffer);
    const indexData = new DataView(indexBytes.buffer, indexBytes.byteOffset + (indexView.byteOffset || 0) + (indices.byteOffset || 0));
    for (let i = 0; i < changed; i++) {
      at[i] = indexType[1] === 1 ? indexData.getUint8(i) : indexType[1] === 2 ? indexData.getUint16(2 * i, true) : indexData.getUint32(4 * i, true);
    }
    const valueView = gltf.bufferViews[replacements.bufferView];
    read(valueView, replacements.byteOffset || 0, size * width, (i, k, v) => { values[at[i] * width + k] = v; }, changed);
  }
  return { count, width, values };
}

function triangleIndices(primitive, count, indices) {
  const mode = primitive.mode ?? 4;
  const at = (i) => (indices ? indices[i] : i);
  const n = indices ? indices.length : count;
  const out = [];
  if (mode === 4) {
    for (let i = 0; i + 2 < n; i += 3) out.push(at(i), at(i + 1), at(i + 2));
  } else if (mode === 5) {
    for (let i = 0; i + 2 < n; i++) {
      if (i % 2 === 0) out.push(at(i), at(i + 1), at(i + 2));
      else out.push(at(i + 1), at(i), at(i + 2));
    }
  } else if (mode === 6) {
    for (let i = 1; i + 1 < n; i++) out.push(at(0), at(i), at(i + 1));
  } else {
    return null;
  }
  return out;
}

/**
 * Returns { meshes: [{ name, mesh, nodes, notes }], notes } for a .glb
 * (Uint8Array or ArrayBuffer) or a .gltf (its text, or the parsed JSON).
 * `resources` maps a buffer's URI or file name to its bytes.
 *
 * Options:
 *   fileTangents  use the TANGENT the file carries, as engines do (default
 *                 true); false builds them, as Blender's importer does
 */
export function readGltf(input, { resources = {}, fileTangents = true } = {}) {
  let gltf;
  let bin = null;
  if (input instanceof ArrayBuffer || ArrayBuffer.isView(input)) {
    const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    if (bytes.byteLength >= 4 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) {
      ({ json: gltf, bin } = parseGlb(bytes));
    } else {
      gltf = JSON.parse(new TextDecoder().decode(bytes));
    }
  } else {
    gltf = typeof input === 'string' ? JSON.parse(input) : input;
  }
  if (!gltf.asset || !String(gltf.asset.version).startsWith('2')) throw new GltfError('Only glTF 2.0 files can be checked.');
  for (const extension of gltf.extensionsRequired || []) {
    if (COMPRESSION[extension]) {
      throw new GltfError(`This file is compressed with ${COMPRESSION[extension]}, which changes the mesh it stores. Export it again without compression to check it.`);
    }
  }
  const cache = new Map();
  const buffers = (index) => {
    if (!cache.has(index)) cache.set(index, bufferBytes(gltf, index, bin, resources));
    return cache.get(index);
  };
  const notes = new Set();

  // Meshes the scene shows, and the nodes that show each.
  const users = new Map();
  const scenes = gltf.scenes || [];
  const roots = scenes.length ? scenes[gltf.scene ?? 0].nodes || [] : (gltf.nodes || []).map((_, i) => i);
  const visit = (index, seen) => {
    if (seen.has(index)) return;
    seen.add(index);
    const node = gltf.nodes[index];
    if (node.mesh !== undefined) {
      if (!users.has(node.mesh)) users.set(node.mesh, []);
      users.get(node.mesh).push(node.name || `Node ${index}`);
    }
    for (const child of node.children || []) visit(child, seen);
  };
  const seen = new Set();
  for (const root of roots) visit(root, seen);
  if (!users.size) (gltf.meshes || []).forEach((_, i) => users.set(i, []));

  const meshes = [];
  for (const [meshIndex, nodes] of [...users].sort((a, b) => a[0] - b[0])) {
    const built = buildMesh(gltf, meshIndex, buffers, fileTangents);
    built.notes.forEach((note) => notes.add(note));
    if (built.mesh) meshes.push({ name: gltf.meshes[meshIndex].name || `Mesh ${meshIndex}`, mesh: built.mesh, nodes, notes: built.notes });
  }
  return { meshes, notes: [...notes] };
}

function buildMesh(gltf, meshIndex, buffers, fileTangents) {
  const notes = [];
  const primitives = gltf.meshes[meshIndex].primitives || [];
  const positions = [];
  const normals = [];
  const uvSets = [];
  const colours = [];
  const tangents = [];
  const signs = [];
  const cornerVerts = [];
  const faceMaterials = [];
  const materialKeys = [];
  let vertexCount = 0;
  let hasColour = false;
  let allTangents = fileTangents;
  let uvCount = Infinity;
  for (const primitive of primitives) {
    let n = 0;
    while (primitive.attributes[`TEXCOORD_${n}`] !== undefined) n++;
    uvCount = Math.min(uvCount, n);
  }
  if (!Number.isFinite(uvCount)) uvCount = 0;
  for (let u = 0; u < uvCount; u++) uvSets.push([]);

  for (const primitive of primitives) {
    if (primitive.attributes.POSITION === undefined) continue;
    const position = readAccessor(gltf, primitive.attributes.POSITION, buffers);
    const indices = primitive.indices !== undefined ? Array.from(readAccessor(gltf, primitive.indices, buffers).values) : null;
    const tris = triangleIndices(primitive, position.count, indices);
    if (!tris) {
      notes.push('Lines and points are left out: they are not triangles.');
      continue;
    }
    // Blender keeps the vertices a primitive uses, in index order.
    const used = [...new Set(tris)].sort((a, b) => a - b);
    const local = new Map(used.map((vertex, i) => [vertex, vertexCount + i]));
    const normal = primitive.attributes.NORMAL !== undefined ? readAccessor(gltf, primitive.attributes.NORMAL, buffers) : null;
    const uvs = uvSets.map((_, u) => readAccessor(gltf, primitive.attributes[`TEXCOORD_${u}`], buffers));
    const colour = primitive.attributes.COLOR_0 !== undefined ? readAccessor(gltf, primitive.attributes.COLOR_0, buffers) : null;
    const tangent = fileTangents && primitive.attributes.TANGENT !== undefined ? readAccessor(gltf, primitive.attributes.TANGENT, buffers) : null;
    if (!tangent) allTangents = false;
    if (colour) hasColour = true;
    if (!normal) notes.push('Part of this mesh has no normals, so they were worked out from its faces.');
    for (const vertex of used) {
      // Blender's axes: glTF's Y up becomes Z up.
      const x = position.values[3 * vertex];
      const y = position.values[3 * vertex + 1];
      const z = position.values[3 * vertex + 2];
      positions.push(f(x), f(-z), f(y));
    }
    const materialKey = primitive.material === undefined ? 'none' : `m${primitive.material}`;
    let slot = materialKeys.indexOf(materialKey);
    if (slot < 0) {
      slot = materialKeys.length;
      materialKeys.push(materialKey);
    }
    for (let t = 0; t < tris.length; t += 3) {
      faceMaterials.push(slot);
      for (let k = 0; k < 3; k++) {
        const vertex = tris[t + k];
        cornerVerts.push(local.get(vertex));
        if (normal) {
          const nx = normal.values[3 * vertex];
          const ny = normal.values[3 * vertex + 1];
          const nz = normal.values[3 * vertex + 2];
          const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
          normals.push(f(nx / length), f(-nz / length), f(ny / length));
        } else {
          normals.push(NaN, NaN, NaN);
        }
        uvs.forEach((uv, u) => uvSets[u].push(f(uv.values[2 * vertex]), f(1 - f(uv.values[2 * vertex + 1]))));
        if (colour) {
          const w = colour.width;
          colours.push(colour.values[w * vertex], colour.values[w * vertex + 1], colour.values[w * vertex + 2], w === 4 ? colour.values[w * vertex + 3] : 1);
        } else {
          colours.push(1, 1, 1, 1);
        }
        if (tangent) {
          tangents.push(f(tangent.values[4 * vertex]), f(-tangent.values[4 * vertex + 2]), f(tangent.values[4 * vertex + 1]));
          signs.push(tangent.values[4 * vertex + 3] < 0 ? -1 : 1);
        }
      }
    }
    vertexCount += used.length;
  }
  if (!cornerVerts.length) return { mesh: null, notes };
  const corners = cornerVerts.length;
  const faceSizes = new Int32Array(corners / 3).fill(3);
  const cornerVertArray = Int32Array.from(cornerVerts);
  const positionArray = Float32Array.from(positions);
  const cornerNormals = Float32Array.from(normals);
  if (cornerNormals.some(Number.isNaN)) {
    fillMissingNormals(cornerNormals, positionArray, cornerVertArray);
  }
  const mesh = {
    positions: positionArray,
    faceSizes,
    cornerVerts: cornerVertArray,
    cornerNormals,
    uvs: uvSets.map((values, u) => ({ name: u === 0 ? 'UVMap' : `UVMap.${String(u).padStart(3, '0')}`, values: Float32Array.from(values) })),
    activeUv: uvSets.length ? 0 : -1,
    tangentUv: uvSets.length ? 0 : -1,
    colour: hasColour ? Float32Array.from(colours) : null,
    // A mesh whose primitives name no material gets no material slot in Blender.
    materialCount: materialKeys.length === 1 && materialKeys[0] === 'none' ? 0 : materialKeys.length,
    faceMaterials: Int32Array.from(faceMaterials),
  };
  if (allTangents && tangents.length === corners * 3) {
    mesh.tangents = Float32Array.from(tangents);
    mesh.signs = Float32Array.from(signs);
    notes.push('Tangents come from the file, as engines read them.');
  }
  if (!uvSets.length) notes.push('No UV map, so no UV seams and no tangents.');
  return { mesh, notes };
}

/** Flat normals for the triangles of a primitive without NORMAL, as Blender shades such a mesh. */
function fillMissingNormals(normals, positions, cornerVerts) {
  for (let c = 0; c < cornerVerts.length; c += 3) {
    if (!Number.isNaN(normals[3 * c])) continue;
    const p = [0, 1, 2].map((k) => {
      const v = 3 * cornerVerts[c + k];
      return [positions[v], positions[v + 1], positions[v + 2]];
    });
    const a = [f(p[0][0] - p[1][0]), f(p[0][1] - p[1][1]), f(p[0][2] - p[1][2])];
    const b = [f(p[1][0] - p[2][0]), f(p[1][1] - p[2][1]), f(p[1][2] - p[2][2])];
    const n = [f(f(a[1] * b[2]) - f(a[2] * b[1])), f(f(a[2] * b[0]) - f(a[0] * b[2])), f(f(a[0] * b[1]) - f(a[1] * b[0]))];
    const length = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1;
    for (let k = 0; k < 3; k++) normals.set([f(n[0] / length), f(n[1] / length), f(n[2] / length)], 3 * (c + k));
  }
}
