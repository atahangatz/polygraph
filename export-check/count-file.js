// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Duck Initiative

/**
 * Files in, counts out: what the export check shows for a set of dropped
 * files. Runs in a worker or on the page; no DOM.
 *
 * files: [{ name, bytes: Uint8Array }]. A .gltf takes its .bin from the same
 * set; an .mtl is read by nobody (the OBJ's usemtl names are enough).
 * Returns { checked: [{ file, kind, meshes: [{ name, nodes, counts, notes }], notes }], skipped: [{ file, reason }] }.
 */

import { readObj } from './readers/obj.js';
import { readGltf, GltfError } from './readers/gltf.js';
import { countMesh } from './core/mesh.js';

const RULES = ['unity', 'unityNoTangents', 'unreal', 'gltf', 'gltfTangents'];

function extension(name) {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

export function countFiles(files) {
  const resources = {};
  for (const file of files) resources[file.name] = file.bytes;
  const checked = [];
  const skipped = [];
  for (const file of files) {
    const kind = extension(file.name);
    if (!['obj', 'glb', 'gltf'].includes(kind)) {
      if (!['mtl', 'bin', 'png', 'jpg', 'jpeg', 'webp', 'ktx2'].includes(kind)) {
        skipped.push({ file: file.name, reason: 'Only .obj, .glb and .gltf files can be checked for now.' });
      }
      continue;
    }
    try {
      const read = kind === 'obj'
        ? readObj(new TextDecoder().decode(file.bytes))
        : readGltf(file.bytes, { resources });
      const items = kind === 'obj' ? read.objects : read.meshes;
      if (!items.length) {
        skipped.push({ file: file.name, reason: 'There are no faces in this file.' });
        continue;
      }
      const meshes = items.map((item) => ({
        name: item.name,
        nodes: item.nodes || [],
        counts: countMesh(item.mesh, { rules: RULES, engineNormals: item.engineNormals || {} }),
        notes: item.notes,
      }));
      const entry = { file: file.name, kind, meshes, notes: read.notes };
      if (read.whole) {
        // Unity's figure for a multi-object OBJ: the file as one mesh (see readObj).
        const counts = countMesh(read.whole.mesh, { rules: ['unity', 'unityNoTangents'] });
        entry.unity = {
          vertices: counts.targets.unity.vertices,
          noTangents: counts.targets.unityNoTangents.vertices,
          estimate: !read.whole.fileNormals,
        };
      }
      checked.push(entry);
    } catch (error) {
      const known = error instanceof GltfError || error.message.startsWith('Not a usable mesh');
      skipped.push({ file: file.name, reason: known ? error.message : `This file couldn't be read (${error.message}).` });
    }
  }
  return { checked, skipped };
}
