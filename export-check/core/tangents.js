// SPDX-FileCopyrightText: 2011 Morten S. Mikkelsen
// SPDX-FileCopyrightText: 2022 Blender Authors
// SPDX-FileCopyrightText: 2026 Duck Initiative (JavaScript port)
//
// SPDX-License-Identifier: Apache-2.0
//
// MikkTSpace tangents, ported line by line from Blender's intern/mikktspace/mikktspace.hh,
// mikk_util.hh and mikk_float3.hh (Apache-2.0). Changed from the original: written in JavaScript,
// run on one thread, and every float operation rounded to 32 bits with Math.fround so the
// results match Blender's own float arithmetic.
//
// Tangents are what Unity and Unreal build when they import a mesh, and the corners where
// they disagree become separate vertices, so the counting core needs the same tangents
// Blender computes.

const f = Math.fround;
const UNSET = 0xffffffff;
const FLT_MIN = 1.17549435e-38;
const PI_F = f(3.1415926535897932);
const C0 = f(1.5707963267);
const C1 = f(-0.213300989);
const C2 = f(0.077980478);
const C3 = f(-0.02164095);

// float3 helpers on plain [x, y, z] arrays, every step rounded to float32.
const sub = (a, b) => [f(a[0] - b[0]), f(a[1] - b[1]), f(a[2] - b[2])];
const add = (a, b) => [f(a[0] + b[0]), f(a[1] + b[1]), f(a[2] + b[2])];
const scale = (a, s) => [f(a[0] * s), f(a[1] * s), f(a[2] * s)];
const dot = (a, b) => f(f(f(a[0] * b[0]) + f(a[1] * b[1])) + f(a[2] * b[2]));
const equal = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

function normalize(a) {
  const length = f(Math.sqrt(dot(a, a)));
  return length !== 0 ? scale(a, f(1 / length)) : a;
}

/** Projects v onto the surface with normal n. */
function project(n, v) {
  return normalize(sub(v, scale(n, dot(n, v))));
}

const notZero = (x) => Math.abs(x) > FLT_MIN;

/** From Cycles' math_fast.h. */
function fastAcos(x) {
  const absolute = Math.abs(x);
  const m = absolute < 1 ? f(1 - f(1 - absolute)) : 1;
  const a = f(f(Math.sqrt(f(1 - m))) * f(C0 + f(m * f(C1 + f(m * f(C2 + f(m * C3)))))));
  return x < 0 ? f(PI_F - a) : a;
}

const packIndex = (face, vert) => ((face << 2) | (vert & 3)) >>> 0;

const rotl = (x, k) => ((x << k) | (x >>> (32 - k))) >>> 0;

function hashUint3(kx, ky, kz) {
  let a = (0xdeadbeef + (2 << 2) + 13) >>> 0;
  let b = a;
  let c = a;
  c = (c + kz) >>> 0;
  b = (b + ky) >>> 0;
  a = (a + kx) >>> 0;
  c = (((c ^ b) >>> 0) - rotl(b, 14)) >>> 0;
  a = (((a ^ c) >>> 0) - rotl(c, 11)) >>> 0;
  b = (((b ^ a) >>> 0) - rotl(a, 25)) >>> 0;
  c = (((c ^ b) >>> 0) - rotl(b, 16)) >>> 0;
  return c;
}

/**
 * MikkTSpace for a mesh of triangles and quads (larger faces are skipped).
 *
 * `mesh` gives, per face and corner of that face:
 *   faceCount, faceSize(f), position(f, v), normal(f, v), texCoord(f, v) -> [u, v, 1]
 * Returns, per corner of every triangle or quad in face order, { tangents: Float32Array (x y z),
 * signs: Float32Array (+1 where the UV mapping keeps orientation, -1 where it mirrors) }.
 */
export function mikktspace(mesh) {
  const nrFaces = mesh.faceCount;
  const triangles = [];
  let nrTSpaces = 0;

  // An initial triangle -> face list. Quads split along their shorter diagonal.
  for (let face = 0; face < nrFaces; face++) {
    const verts = mesh.faceSize(face);
    if (verts !== 3 && verts !== 4) continue;
    const triA = newTriangle(face, nrTSpaces);
    triangles.push(triA);
    if (verts === 3) {
      setVertices(triA, 0, 1, 2);
    } else {
      const triB = newTriangle(face, nrTSpaces);
      triangles.push(triB);
      let d02 = dot(sub(mesh.texCoord(face, 2), mesh.texCoord(face, 0)), sub(mesh.texCoord(face, 2), mesh.texCoord(face, 0)));
      let d13 = dot(sub(mesh.texCoord(face, 3), mesh.texCoord(face, 1)), sub(mesh.texCoord(face, 3), mesh.texCoord(face, 1)));
      let diagonal02;
      if (d02 !== d13) {
        diagonal02 = d02 < d13;
      } else {
        const p02 = sub(mesh.position(face, 2), mesh.position(face, 0));
        const p13 = sub(mesh.position(face, 3), mesh.position(face, 1));
        d02 = dot(p02, p02);
        d13 = dot(p13, p13);
        diagonal02 = !(d13 < d02);
      }
      if (diagonal02) {
        setVertices(triA, 0, 1, 2);
        setVertices(triB, 0, 2, 3);
      } else {
        setVertices(triA, 0, 1, 3);
        setVertices(triB, 1, 2, 3);
      }
    }
    nrTSpaces += verts;
  }
  const out = { tangents: new Float32Array(nrTSpaces * 3), signs: new Float32Array(nrTSpaces) };
  if (!triangles.length) return out;

  const unpack = (id) => [id >>> 2, id & 3];
  const position = (id) => { const [face, vert] = unpack(id); return mesh.position(face, vert); };
  const normal = (id) => { const [face, vert] = unpack(id); return mesh.normal(face, vert); };
  const texCoord = (id) => { const [face, vert] = unpack(id); return mesh.texCoord(face, vert); };

  // Weld identical vertices (position, normal and texcoord all equal, bit for bit).
  const shared = new Map();
  const bits = new Float32Array(9);
  const words = new Uint32Array(bits.buffer);
  for (const triangle of triangles) {
    for (let i = 0; i < 3; i++) {
      const id = triangle.vertices[i];
      const p = position(id);
      const n = normal(id);
      const t = texCoord(id);
      bits.set([p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1], t[2]]);
      // NaN never equals anything, itself included.
      const key = bits.some(Number.isNaN) ? `nan${id}` : words.join(',');
      const first = shared.get(key);
      if (first === undefined) shared.set(key, id);
      else triangle.vertices[i] = first;
    }
  }

  // Degenerate triangles go last, and quads with one good triangle are marked.
  const totalTriangles = triangles.length;
  let degenerate = 0;
  for (const triangle of triangles) {
    const p0 = position(triangle.vertices[0]);
    const p1 = position(triangle.vertices[1]);
    const p2 = position(triangle.vertices[2]);
    if (equal(p0, p1) || equal(p0, p2) || equal(p1, p2)) {
      triangle.markDegenerate = true;
      degenerate++;
    }
  }
  const nrTriangles = totalTriangles - degenerate;
  if (degenerate) {
    for (let t = 0; t < totalTriangles - 1; t++) {
      const a = triangles[t];
      const b = triangles[t + 1];
      if (a.faceIdx !== b.faceIdx) continue;
      if (a.markDegenerate !== b.markDegenerate) {
        a.quadOneDegenTri = true;
        b.quadOneDegenTri = true;
      }
    }
    const good = triangles.filter((triangle) => !triangle.markDegenerate);
    const bad = triangles.filter((triangle) => triangle.markDegenerate);
    triangles.length = 0;
    triangles.push(...good, ...bad);
  }

  const tSpaces = Array.from({ length: nrTSpaces }, () => ({ tangent: [1, 0, 0], counter: 0, orientPreserving: false }));
  if (nrTriangles > 0) {
    initTriangles(triangles, nrTriangles, position, texCoord);
    buildNeighbors(triangles, nrTriangles);
    const groups = buildGroups(triangles, nrTriangles);
    generateTSpaces(triangles, nrTriangles, groups, tSpaces, position, normal);
    degenEpilogue(triangles, nrTriangles, totalTriangles, tSpaces, mesh);
  }

  for (let i = 0; i < nrTSpaces; i++) {
    out.tangents[3 * i] = tSpaces[i].tangent[0];
    out.tangents[3 * i + 1] = tSpaces[i].tangent[1];
    out.tangents[3 * i + 2] = tSpaces[i].tangent[2];
    out.signs[i] = tSpaces[i].orientPreserving ? 1 : -1;
  }
  return out;
}

function newTriangle(faceIdx, tSpaceIdx) {
  return {
    neighbor: [UNSET, UNSET, UNSET],
    group: [UNSET, UNSET, UNSET],
    vertices: [0, 0, 0],
    faceVertex: [0, 0, 0],
    tangent: [0, 0, 0],
    faceIdx,
    tSpaceIdx,
    markDegenerate: false,
    quadOneDegenTri: false,
    groupWithAny: true,
    orientPreserving: false,
  };
}

function setVertices(triangle, i0, i1, i2) {
  triangle.faceVertex = [i0, i1, i2];
  triangle.vertices = [packIndex(triangle.faceIdx, i0), packIndex(triangle.faceIdx, i1), packIndex(triangle.faceIdx, i2)];
}

function signedTexArea(triangle, texCoord) {
  const t1 = texCoord(triangle.vertices[0]);
  const t2 = texCoord(triangle.vertices[1]);
  const t3 = texCoord(triangle.vertices[2]);
  const t21x = f(t2[0] - t1[0]);
  const t21y = f(t2[1] - t1[1]);
  const t31x = f(t3[0] - t1[0]);
  const t31y = f(t3[1] - t1[1]);
  return f(f(t21x * t31y) - f(t21y * t31x));
}

function initTriangles(triangles, nrTriangles, position, texCoord) {
  for (let t = 0; t < nrTriangles; t++) {
    const triangle = triangles[t];
    const v1 = position(triangle.vertices[0]);
    const v2 = position(triangle.vertices[1]);
    const v3 = position(triangle.vertices[2]);
    const t1 = texCoord(triangle.vertices[0]);
    const t2 = texCoord(triangle.vertices[1]);
    const t3 = texCoord(triangle.vertices[2]);
    const t21x = f(t2[0] - t1[0]);
    const t31x = f(t3[0] - t1[0]);
    const t21y = f(t2[1] - t1[1]);
    const t31y = f(t3[1] - t1[1]);
    const d1 = sub(v2, v1);
    const d2 = sub(v3, v1);
    const signedAreaSTx2 = f(f(t21x * t31y) - f(t21y * t31x));
    const vOs = sub(scale(d1, t31y), scale(d2, t21y));
    const vOt = add(scale(d1, f(-t31x)), scale(d2, t21x));
    triangle.orientPreserving = signedAreaSTx2 > 0;
    if (notZero(signedAreaSTx2)) {
      const lenOs2 = dot(vOs, vOs);
      const lenOt2 = dot(vOt, vOt);
      const fS = triangle.orientPreserving ? 1 : -1;
      if (notZero(lenOs2)) triangle.tangent = scale(vOs, f(fS / f(Math.sqrt(lenOs2))));
      if (notZero(lenOs2) && notZero(lenOt2)) triangle.groupWithAny = false;
    }
  }
  // Force otherwise healthy quads to one orientation.
  for (let t = 0; t < nrTriangles - 1; t++) {
    const a = triangles[t];
    const b = triangles[t + 1];
    if (a.faceIdx !== b.faceIdx) continue;
    if (!(a.markDegenerate || b.markDegenerate) && a.orientPreserving !== b.orientPreserving) {
      let first = false;
      if (b.groupWithAny) first = true;
      else if (Math.abs(signedTexArea(a, texCoord)) >= Math.abs(signedTexArea(b, texCoord))) first = true;
      if (first) b.orientPreserving = a.orientPreserving;
      else a.orientPreserving = b.orientPreserving;
    }
  }
}

function buildNeighbors(triangles, nrTriangles) {
  const entries = [];
  for (let t = 0; t < nrTriangles; t++) {
    const triangle = triangles[t];
    for (let i = 0; i < 3; i++) {
      const i0 = triangle.vertices[i];
      const i1 = triangle.vertices[i !== 2 ? i + 1 : 0];
      entries.push({ key: hashUint3(Math.max(i0, i1), Math.min(i0, i1), 0), t, i });
    }
  }
  // Stable, like the radix sort it replaces: entries with one key keep the order they were added in.
  entries.sort((a, b) => a.key - b.key || a.t - b.t || a.i - b.i);
  for (let e = 0; e < entries.length; e++) {
    const a = entries[e];
    const triA = triangles[a.t];
    if (triA.neighbor[a.i] !== UNSET) continue;
    const i0A = triA.vertices[a.i];
    const i1A = triA.vertices[a.i !== 2 ? a.i + 1 : 0];
    for (let j = e + 1; j < entries.length; j++) {
      const b = entries[j];
      if (b.key !== a.key) break;
      const triB = triangles[b.t];
      if (triB.neighbor[b.i] !== UNSET) continue;
      const i1B = triB.vertices[b.i];
      const i0B = triB.vertices[b.i !== 2 ? b.i + 1 : 0];
      if (i0A === i0B && i1A === i1B) {
        triA.neighbor[a.i] = b.t;
        triB.neighbor[b.i] = a.t;
        break;
      }
    }
  }
}

function buildGroups(triangles, nrTriangles) {
  const groups = [];
  const assign = (start, groupId) => {
    // assignRecur, with an explicit stack in the same visiting order.
    const stack = [start];
    while (stack.length) {
      const t = stack.pop();
      if (t === UNSET) continue;
      const triangle = triangles[t];
      const group = groups[groupId];
      const rep = group.vertexRepresentative;
      const i = triangle.vertices[0] === rep ? 0 : triangle.vertices[1] === rep ? 1 : triangle.vertices[2] === rep ? 2 : 3;
      if (i === 3) continue;
      if (triangle.group[i] !== UNSET) continue;
      if (triangle.groupWithAny && triangle.group[0] === UNSET && triangle.group[1] === UNSET
        && triangle.group[2] === UNSET) {
        triangle.orientPreserving = group.orientPreserving;
      }
      if (triangle.orientPreserving !== group.orientPreserving) continue;
      triangle.group[i] = groupId;
      // Left first, then right: pushed in reverse so the left side is walked first.
      stack.push(triangle.neighbor[i > 0 ? i - 1 : 2]);
      stack.push(triangle.neighbor[i]);
    }
  };
  for (let t = 0; t < nrTriangles; t++) {
    const triangle = triangles[t];
    for (let i = 0; i < 3; i++) {
      if (triangle.groupWithAny || triangle.group[i] !== UNSET) continue;
      const groupId = groups.length;
      triangle.group[i] = groupId;
      groups.push({ tangent: [0, 0, 0], vertexRepresentative: triangle.vertices[i],
        orientPreserving: triangle.orientPreserving });
      assign(triangle.neighbor[i], groupId);
      assign(triangle.neighbor[i > 0 ? i - 1 : 2], groupId);
    }
  }
  return groups;
}

function generateTSpaces(triangles, nrTriangles, groups, tSpaces, position, normal) {
  for (let t = 0; t < nrTriangles; t++) {
    const triangle = triangles[t];
    if (triangle.groupWithAny) continue;
    const n = [normal(triangle.vertices[0]), normal(triangle.vertices[1]), normal(triangle.vertices[2])];
    const p = [position(triangle.vertices[0]), position(triangle.vertices[1]), position(triangle.vertices[2])];
    const cosines = [
      dot(project(n[0], sub(p[1], p[0])), project(n[0], sub(p[2], p[0]))),
      dot(project(n[1], sub(p[2], p[1])), project(n[1], sub(p[0], p[1]))),
      dot(project(n[2], sub(p[0], p[2])), project(n[2], sub(p[1], p[2]))),
    ];
    for (let i = 0; i < 3; i++) {
      const groupId = triangle.group[i];
      if (groupId === UNSET) continue;
      const angle = fastAcos(Math.min(1, Math.max(-1, cosines[i])));
      const tangent = scale(project(n[i], triangle.tangent), angle);
      groups[groupId].tangent = add(groups[groupId].tangent, tangent);
    }
  }
  for (const group of groups) group.tangent = normalize(group.tangent);
  for (let t = 0; t < nrTriangles; t++) {
    const triangle = triangles[t];
    for (let i = 0; i < 3; i++) {
      const groupId = triangle.group[i];
      if (groupId === UNSET) continue;
      const group = groups[groupId];
      const tSpace = tSpaces[triangle.tSpaceIdx + triangle.faceVertex[i]];
      if (tSpace.counter === 0) {
        tSpace.tangent = group.tangent;
      } else if (!equal(tSpace.tangent, group.tangent)) {
        // Averaging equal tangents would move them a little and split them later, so equal ones are left alone.
        tSpace.tangent = normalize(add(tSpace.tangent, group.tangent));
      }
      tSpace.counter++;
      tSpace.orientPreserving = group.orientPreserving;
    }
  }
}

function degenEpilogue(triangles, nrTriangles, totalTriangles, tSpaces, mesh) {
  if (nrTriangles === totalTriangles) return;
  const good = new Map();
  for (let t = 0; t < nrTriangles; t++) {
    for (let i = 0; i < 3; i++) {
      if (!good.has(triangles[t].vertices[i])) good.set(triangles[t].vertices[i], [t, i]);
    }
  }
  // Degenerate triangles copy the space of a good triangle with the same welded vertex.
  for (let t = nrTriangles; t < totalTriangles; t++) {
    const triangle = triangles[t];
    if (triangle.quadOneDegenTri) continue;
    for (let i = 0; i < 3; i++) {
      const found = good.get(triangle.vertices[i]);
      if (!found) continue;
      const [tSrc, iSrc] = found;
      const source = tSpaces[triangles[tSrc].tSpaceIdx + triangles[tSrc].faceVertex[iSrc]];
      tSpaces[triangle.tSpaceIdx + triangle.faceVertex[i]] = { ...source };
    }
  }
  // A quad with one good triangle: its missing corner copies the corner at the same position.
  for (let t = 0; t < nrTriangles; t++) {
    const triangle = triangles[t];
    if (!triangle.quadOneDegenTri) continue;
    const flags = (1 << triangle.faceVertex[0]) | (1 << triangle.faceVertex[1]) | (1 << triangle.faceVertex[2]);
    let missing = 0;
    if ((flags & 2) === 0) missing = 1;
    else if ((flags & 4) === 0) missing = 2;
    else if ((flags & 8) === 0) missing = 3;
    const face = triangle.faceIdx;
    const target = mesh.position(face, missing);
    for (let i = 0; i < 3; i++) {
      const corner = triangle.faceVertex[i];
      if (equal(mesh.position(face, corner), target)) {
        tSpaces[triangle.tSpaceIdx + missing] = { ...tSpaces[triangle.tSpaceIdx + corner] };
        break;
      }
    }
  }
}
