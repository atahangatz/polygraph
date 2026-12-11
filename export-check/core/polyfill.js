// SPDX-FileCopyrightText: 2023 Blender Authors
// SPDX-FileCopyrightText: 2026 Duck Initiative (JavaScript port)
//
// SPDX-License-Identifier: GPL-2.0-or-later
//
// N-gons split into triangles the way Blender splits them: the face normal from Newell's method, the corners
// projected along it, ear clipping, then edges turned for the best shaped triangles. Ported from Blender 5.3's
// bmesh_polygon.cc (BM_face_triangulate), polyfill_2d.cc, polyfill_2d_beautify.cc, BLI_heap.cc and the math
// helpers they use. Changed from the original: written in JavaScript, every float operation rounded to 32 bits with
// Math.fround so the results match Blender's own.
//
// Tangents are built per triangle, so a mesh's tangents depend on how its n-gons are split.

const f = Math.fround;
const CONCAVE = -1;
const TANGENTIAL = 0;
const CONVEX = 1;
const NONE = 0xffffffff;
const FLT_MAX = 3.4028234663852886e38;
const FLT_EPSILON = f(1.1920928955078125e-7);
const EPS_ZERO_AREA = f(1e-12);
const ROTATE_LIMIT = f(-1e-6);
const NORMAL_LIMIT = f(1.0e-35);

// Projection.

/** The normal of a face of more than four corners: Newell's method, normalized (zero when there is none). */
export function newellNormal(points) {
  let x = 0;
  let y = 0;
  let z = 0;
  let prev = points[points.length - 1];
  for (const curr of points) {
    x = f(x + f(f(prev[1] - curr[1]) * f(prev[2] + curr[2])));
    y = f(y + f(f(prev[2] - curr[2]) * f(prev[0] + curr[0])));
    z = f(z + f(f(prev[0] - curr[0]) * f(prev[1] + curr[1])));
    prev = curr;
  }
  const d = f(f(f(x * x) + f(y * y)) + f(z * z));
  if (!(d > NORMAL_LIMIT)) return [0, 0, 0];
  const scale = f(1 / f(Math.sqrt(d)));
  return [f(x * scale), f(y * scale), f(z * scale)];
}

/** Points projected onto the plane of `normal`, seen from the side it points away from (axis_dominant_v3_to_m3_negate). */
export function project(points, normal) {
  const n = [-normal[0], -normal[1], -normal[2]];
  let a;
  let b;
  const lengthSquared = f(f(n[0] * n[0]) + f(n[1] * n[1]));
  if (lengthSquared > FLT_EPSILON) {
    const d = f(1 / f(Math.sqrt(lengthSquared)));
    a = [f(n[1] * d), f(-n[0] * d), 0];
    b = [f(-n[2] * a[1]), f(n[2] * a[0]), f(f(n[0] * a[1]) - f(n[1] * a[0]))];
  } else {
    a = [n[2] < 0 ? -1 : 1, 0, 0];
    b = [0, 1, 0];
  }
  return points.map((p) => [
    f(f(f(a[0] * p[0]) + f(a[1] * p[1])) + f(a[2] * p[2])),
    f(f(f(b[0] * p[0]) + f(b[1] * p[1])) + f(b[2] * p[2])),
  ]);
}

// Ear clipping (polyfill_2d.cc).

function signOf(a) {
  if (a > 0) return CONVEX;
  if (a === 0) return TANGENTIAL;
  return CONCAVE;
}

function spanSign(v1, v2, v3) {
  // area_tri_signed_v2_alt_2x(v3, v2, v1)
  const d2x = f(v2[0] - v3[0]);
  const d2y = f(v2[1] - v3[1]);
  const d3x = f(v1[0] - v3[0]);
  const d3y = f(v1[1] - v3[1]);
  return signOf(f(f(d2x * d3y) - f(d3x * d2y)));
}

/** Edges and constants for the inside-triangle test Blender runs for every candidate ear. */
function insideTest(v0, v1, v2) {
  const e0x = f(v1[0] - v0[0]);
  const e0y = f(v1[1] - v0[1]);
  const e1x = f(v2[0] - v1[0]);
  const e1y = f(v2[1] - v1[1]);
  const e2x = f(v0[0] - v2[0]);
  const e2y = f(v0[1] - v2[1]);
  const c0 = f(f(e0x * v0[1]) - f(v0[0] * e0y));
  const c1 = f(f(e1x * v1[1]) - f(v1[0] * e1y));
  const c2 = f(f(e2x * v2[1]) - f(v2[0] * e2y));
  return (co) => f(f(f(e1y * co[0]) - f(e1x * co[1])) + c1) >= 0
    && f(f(f(e2y * co[0]) - f(e2x * co[1])) + c2) >= 0
    && f(f(f(e0y * co[0]) - f(e0x * co[1])) + c0) >= 0;
}

// The 2D tree of concave corners Blender searches for corners inside a candidate ear. Its shape decides which
// corner a search meets first, and for a flat (zero area) ear which corners it meets at all, so it is built and
// pruned exactly as Blender 5.3 builds and prunes it.

const REMOVED = 1;

class CornerTree {
  constructor(coords, members) {
    this.coords = coords;
    this.nodes = members.map((index) => ({ neg: NONE, pos: NONE, index, axis: 0, flag: 0, parent: NONE }));
    this.count = this.nodes.length;
    this.map = new Uint32Array(coords.length).fill(NONE);
    this.root = this.balance(0, this.nodes.length, 0);
    this.nodes.forEach((node, i) => {
      if (node.neg !== NONE) this.nodes[node.neg].parent = i;
      if (node.pos !== NONE) this.nodes[node.pos].parent = i;
      this.map[node.index] = i;
    });
    if (this.root !== NONE) this.nodes[this.root].parent = NONE;
  }

  /** kdtree2d_balance_recursive: a quick-sort partition around the median, then each half. */
  balance(offset, count, axis) {
    const nodes = this.nodes;
    const coords = this.coords;
    if (count <= 0) return NONE;
    if (count === 1) return offset;
    const value = (k) => coords[nodes[offset + k].index][axis];
    const swap = (a, b) => {
      const t = nodes[offset + a].index;
      nodes[offset + a].index = nodes[offset + b].index;
      nodes[offset + b].index = t;
    };
    let neg = 0;
    let pos = count - 1;
    const median = count >> 1;
    while (pos > neg) {
      const co = value(pos);
      let i = neg - 1;
      let j = pos;
      for (;;) {
        while (value(++i) < co) { /* pass */ }
        while (value(--j) > co && j > neg) { /* pass */ }
        if (i >= j) break;
        swap(i, j);
      }
      swap(i, pos);
      if (i >= median) pos = i - 1;
      if (i <= median) neg = i + 1;
    }
    const node = nodes[offset + median];
    node.axis = axis;
    const other = axis ? 0 : 1;
    node.neg = this.balance(offset, median, other);
    node.pos = this.balance(offset + median + 1, count - (median + 1), other);
    return offset + median;
  }

  has(index) {
    return this.map[index] !== NONE;
  }

  /** kdtree2d_node_remove: flags the node, then folds away removed nodes left with one child or none. */
  remove(index) {
    let nodeIndex = this.map[index];
    if (nodeIndex === NONE) return;
    this.map[index] = NONE;
    let node = this.nodes[nodeIndex];
    this.count--;
    node.flag |= REMOVED;
    while (node.parent !== NONE) {
      let child;
      if (node.neg === NONE) child = node.pos;
      else if (node.pos === NONE) child = node.neg;
      else break;
      const parent = this.nodes[node.parent];
      if (parent.neg === nodeIndex) parent.neg = child;
      else parent.pos = child;
      if (child !== NONE) this.nodes[child].parent = node.parent;
      if ((parent.flag & REMOVED) === 0) break;
      nodeIndex = node.parent;
      node = parent;
    }
  }

  /** kdtree2d_isect_tri: the first corner (other than the triangle's own) inside triangle `tri`, or NONE. */
  inside(tri) {
    const vs = tri.map((i) => this.coords[i]);
    const bounds = [0, 1].map((axis) => [
      Math.min(vs[0][axis], vs[1][axis], vs[2][axis]), Math.max(vs[0][axis], vs[1][axis], vs[2][axis])]);
    const third = f(1 / 3);
    const centre = [0, 1].map((axis) => f(f(f(vs[0][axis] + vs[1][axis]) + vs[2][axis]) * third));
    const test = insideTest(vs[0], vs[1], vs[2]);
    const search = (node) => {
      const co = this.coords[node.index];
      if ((node.flag & REMOVED) === 0 && test(co) && !tri.includes(node.index)) return node.index;
      const axis = node.axis;
      const neg = () => (node.neg !== NONE && co[axis] >= bounds[axis][0] ? search(this.nodes[node.neg]) : NONE);
      const pos = () => (node.pos !== NONE && co[axis] <= bounds[axis][1] ? search(this.nodes[node.pos]) : NONE);
      if (centre[axis] > co[axis]) {
        const hit = pos();
        return hit !== NONE ? hit : neg();
      }
      const hit = neg();
      return hit !== NONE ? hit : pos();
    };
    return search(this.nodes[this.root]);
  }

  /** kdtree2d_isect_tri_single: is corner `index` still in the tree and inside triangle `tri`? */
  insideOne(tri, index) {
    if (!this.has(index) || tri.includes(index)) return false;
    const vs = tri.map((i) => this.coords[i]);
    return insideTest(vs[0], vs[1], vs[2])(this.coords[index]);
  }
}

/** Triangles (as corner indices) for a polygon, its points in the order Blender passes them (coords_sign 1). */
export function polyfill(coords) {
  const count = coords.length;
  const tris = [];
  const next = new Int32Array(count);
  const prev = new Int32Array(count);
  const index = new Int32Array(count);
  const sign = new Int8Array(count);
  // The corner that last blocked each ear, and whether that ear's triangle changed since.
  const lastHit = new Uint32Array(count).fill(NONE);
  const dirty = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    next[i] = (i + 1) % count;
    prev[i] = (i + count - 1) % count;
    index[i] = i;
  }
  let head = 0;
  let remaining = count;
  let concave = 0;
  const signCalc = (pi) => {
    sign[pi] = spanSign(coords[index[prev[pi]]], coords[index[pi]], coords[index[next[pi]]]);
  };
  for (let i = 0; i < count; i++) {
    signCalc(i);
    if (sign[i] !== CONVEX) concave++;
  }
  const members = [];
  for (let i = 0; i < count; i++) if (sign[i] !== CONVEX) members.push(index[i]);
  const tree = concave ? new CornerTree(coords, members) : null;

  const earTipCheck = (pi, accept) => {
    if (concave === 0) return true;
    if (sign[pi] !== accept) return false;
    const tri = [index[pi], index[next[pi]], index[prev[pi]]];
    const cached = lastHit[pi];
    if (cached !== NONE) {
      if (!dirty[pi]) {
        if (tree.has(cached)) return false;
      } else if (tree.insideOne(tri, cached)) {
        dirty[pi] = 0;
        return false;
      }
    }
    const hit = tree.inside(tri);
    if (hit !== NONE) {
      lastHit[pi] = hit;
      dirty[pi] = 0;
      return false;
    }
    return true;
  };

  const earTipFind = (start, reverse) => {
    for (let accept = CONVEX; accept >= TANGENTIAL; accept--) {
      let pi = start;
      for (let i = remaining; i > 0; i--) {
        if (earTipCheck(pi, accept)) return pi;
        pi = reverse ? prev[pi] : next[pi];
      }
    }
    // A degenerate polygon: take a corner that isn't concave, or failing that, the last one looked at.
    let pi = start;
    for (let i = remaining; i > 0; i--) {
      if (sign[pi] !== CONCAVE) return pi;
      pi = next[pi];
    }
    return pi;
  };

  const remove = (pi) => {
    if (tree && tree.count) tree.remove(index[pi]);
    next[prev[pi]] = next[pi];
    prev[next[pi]] = prev[pi];
    if (head === pi) head = next[pi];
    remaining--;
  };

  let start = head;
  let reverse = false;
  while (remaining > 3) {
    const ear = earTipFind(start, reverse);
    if (sign[ear] !== CONVEX) concave--;
    const before = prev[ear];
    const after = next[ear];
    tris.push([index[before], index[ear], index[after]]);
    remove(ear);
    dirty[before] = 1;
    dirty[after] = 1;
    const signBefore = sign[before];
    const signAfter = sign[after];
    if (signBefore !== CONVEX) {
      signCalc(before);
      if (sign[before] === CONVEX) {
        concave--;
        tree.remove(index[before]);
      }
    }
    if (signAfter !== CONVEX) {
      signCalc(after);
      if (sign[after] === CONVEX) {
        concave--;
        tree.remove(index[after]);
      }
    }
    start = reverse ? prev[before] : next[after];
    if (sign[start] !== CONVEX) {
      start = reverse ? prev[start] : next[start];
      reverse = !reverse;
    }
  }
  if (remaining === 3) {
    tris.push([index[head], index[next[head]], index[next[next[head]]]]);
  }
  return tris;
}

// Edge turning (polyfill_2d_beautify.cc), driven by Blender's binary heap (BLI_heap.cc).

class Heap {
  constructor() {
    this.tree = [];
  }

  get empty() {
    return this.tree.length === 0;
  }

  swap(i, j) {
    const a = this.tree[i];
    const b = this.tree[j];
    a.index = j;
    this.tree[j] = a;
    b.index = i;
    this.tree[i] = b;
  }

  down(i) {
    const size = this.tree.length;
    for (;;) {
      const l = 2 * i + 1;
      const r = 2 * i + 2;
      let smallest = i;
      if (l < size && this.tree[l].value < this.tree[smallest].value) smallest = l;
      if (r < size && this.tree[r].value < this.tree[smallest].value) smallest = r;
      if (smallest === i) break;
      this.swap(i, smallest);
      i = smallest;
    }
  }

  up(i) {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.tree[p].value < this.tree[i].value) break;
      this.swap(p, i);
      i = p;
    }
  }

  insert(value, ptr) {
    const node = { value, ptr, index: this.tree.length };
    this.tree.push(node);
    this.up(node.index);
    return node;
  }

  popMin() {
    const ptr = this.tree[0].ptr;
    const last = this.tree.length - 1;
    if (last > 0) {
      this.swap(0, last);
      this.tree.pop();
      this.down(0);
    } else {
      this.tree.pop();
    }
    return ptr;
  }

  remove(node) {
    let i = node.index;
    while (i > 0) {
      const p = (i - 1) >> 1;
      this.swap(p, i);
      i = p;
    }
    this.popMin();
  }

  update(node, value, ptr) {
    node.ptr = ptr;
    if (value < node.value) {
      node.value = value;
      this.up(node.index);
    } else if (value > node.value) {
      node.value = value;
      this.down(node.index);
    }
  }
}

function crossTri(v1, v2, v3) {
  return f(f(f(v1[0] - v2[0]) * f(v2[1] - v3[1])) + f(f(v1[1] - v2[1]) * f(v3[0] - v2[0])));
}

function length(a, b) {
  const x = f(a[0] - b[0]);
  const y = f(a[1] - b[1]);
  return f(Math.sqrt(f(f(x * x) + f(y * y))));
}

/** How much better the quad v1..v4 gets when its diagonal 2-4 turns into 1-3 (negative: better). */
function quadRotateCost(v1, v2, v3, v4) {
  const a234 = crossTri(v2, v3, v4);
  const a241 = crossTri(v2, v4, v1);
  const a123 = crossTri(v1, v2, v3);
  const a134 = crossTri(v1, v3, v4);
  const area = f(f(f(f(Math.abs(a234) + Math.abs(a241)) + Math.abs(a123)) + Math.abs(a134)) / 8);
  if ((a123 >= 0) !== (a134 >= 0)) return { cost: FLT_MAX, area };
  if (Math.abs(a123) <= EPS_ZERO_AREA || Math.abs(a134) <= EPS_ZERO_AREA) return { cost: FLT_MAX, area };
  if ((a234 >= 0) !== (a241 >= 0)) return { cost: -FLT_MAX, area };
  if (Math.abs(a234) <= EPS_ZERO_AREA || Math.abs(a241) <= EPS_ZERO_AREA) return { cost: -FLT_MAX, area };
  const l12 = length(v1, v2);
  const l23 = length(v2, v3);
  const l34 = length(v3, v4);
  const l41 = length(v4, v1);
  const l13 = length(v1, v3);
  const l24 = length(v2, v4);
  const fac24 = f(f(Math.abs(a234) / f(f(l23 + l34) + l24)) + f(Math.abs(a241) / f(f(l41 + l12) + l24)));
  const fac13 = f(f(Math.abs(a123) / f(f(l12 + l23) + l13)) + f(Math.abs(a134) / f(f(l34 + l41) + l13)));
  return { cost: f(fac24 - fac13), area };
}

/** Turns the inner edges of `tris` (from polyfill) wherever that gives better shaped triangles. In place. */
export function beautify(coords, tris) {
  const last = coords.length - 1;
  const halfCount = 3 * tris.length;
  const vert = new Uint32Array(halfCount);
  const nextEdge = new Uint32Array(halfCount);
  const radial = new Uint32Array(halfCount).fill(NONE);
  const base = new Uint32Array(halfCount).fill(NONE);
  const order = [];
  for (let i = 0; i < tris.length; i++) {
    for (let curr = 0, previous = 2; curr < 3; previous = curr++) {
      const ePrev = 3 * i + previous;
      vert[ePrev] = tris[i][previous];
      nextEdge[ePrev] = 3 * i + curr;
      let a = tris[i][previous];
      let b = tris[i][curr];
      if (a > b) [a, b] = [b, a];
      const boundary = a + 1 === b || (a === 0 && b === last);
      if (!boundary) order.push([a, b, ePrev]);
    }
  }
  order.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
  for (let i = 0, baseIndex = 0; i < order.length; baseIndex++) {
    const a = order[i++][2];
    const b = order[i++][2];
    radial[a] = b;
    radial[b] = a;
    base[a] = baseIndex;
    base[b] = baseIndex;
  }

  const rotateCost = (e) => {
    const eb = radial[e];
    const v1 = coords[vert[nextEdge[nextEdge[e]]]];
    const v2 = coords[vert[e]];
    const v3 = coords[vert[nextEdge[nextEdge[eb]]]];
    const v4 = coords[vert[eb]];
    return quadRotateCost(v1, v2, v3, v4);
  };

  const heap = new Heap();
  const table = new Array(order.length / 2).fill(null);
  for (let i = 0; i < halfCount; i++) {
    if (radial[i] !== NONE && radial[i] < i) {
      const { cost } = rotateCost(i);
      table[base[i]] = cost < 0 ? heap.insert(cost, i) : null;
    }
  }

  const updateSingle = (e) => {
    const i = base[e];
    const { cost, area } = rotateCost(e);
    if (cost < f(ROTATE_LIMIT * Math.max(area, 1))) {
      if (table[i] === null) table[i] = heap.insert(cost, e);
      else heap.update(table[i], cost, e);
    } else if (table[i] !== null) {
      heap.remove(table[i]);
      table[i] = null;
    }
  };

  const rotate = (e) => {
    const ed0 = e;
    const ed1 = nextEdge[ed0];
    const ed2 = nextEdge[ed1];
    const ed3 = radial[e];
    const ed4 = nextEdge[ed3];
    const ed5 = nextEdge[ed4];
    nextEdge[ed0] = ed2;
    nextEdge[ed1] = ed3;
    nextEdge[ed2] = ed4;
    nextEdge[ed3] = ed5;
    nextEdge[ed4] = ed0;
    nextEdge[ed5] = ed1;
    vert[ed0] = vert[ed5];
    vert[ed3] = vert[ed2];
  };

  while (!heap.empty) {
    const e = heap.popMin();
    table[base[e]] = null;
    rotate(e);
    const around = [nextEdge[e]];
    around.push(nextEdge[around[0]]);
    const other = radial[e];
    around.push(nextEdge[other]);
    around.push(nextEdge[around[2]]);
    for (const edge of around) if (base[edge] !== NONE) updateSingle(edge);
  }

  let t = 0;
  for (let i = 0; i < halfCount; i++) {
    if (vert[i] === NONE) continue;
    let e = i;
    const tri = [vert[e]];
    vert[e] = NONE;
    e = nextEdge[e];
    tri.push(vert[e]);
    vert[e] = NONE;
    e = nextEdge[e];
    tri.push(vert[e]);
    vert[e] = NONE;
    tris[t++] = tri;
  }
  return tris;
}

/**
 * Triangles for one face of more than four corners, as corner indices of that face, in the order Blender makes
 * them. `points` are the corners' positions. `normal` is the face normal to project along; leave it out to use
 * the face's own (Newell's method), as Blender does when the face normal is up to date.
 */
export function triangulateFace(points, normal = newellNormal(points)) {
  const coords = project(points, normal);
  return beautify(coords, polyfill(coords));
}
