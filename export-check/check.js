// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Duck Initiative

// The export check page: files in from a drop or the picker, counted in a worker, shown per mesh.
// Nothing leaves the browser.

import { countFiles } from './count-file.js';

const drop = document.getElementById('drop');
const picker = document.getElementById('pick');
const status = document.getElementById('status');
const results = document.getElementById('results');

const number = new Intl.NumberFormat('en-US');
const TARGETS = [
  { rule: 'unity', name: 'Unity', also: ['unityNoTangents', 'with Tangents set to None or Import'] },
  { rule: 'unreal', name: 'Unreal Engine' },
  { rule: 'gltf', name: 'glTF', also: ['gltfTangents', 'with tangents exported'] },
];

function causeName(cause, uvMaps) {
  if (cause.startsWith('UV:')) return uvMaps > 1 ? `UV seams in ${cause.slice(3)}` : 'UV seams';
  return { NORMALS: 'hard edges', TANGENTS: 'tangents', COLOUR: 'colours', MATERIALS: 'material borders' }[cause] || cause;
}

function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'class') node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

// The Unity and Unreal counts start from the points in space; glTF starts from Blender's own vertices.
function breakdown(rule, target, uvMaps, kind) {
  const added = target.added.reduce((sum, [, n]) => sum + n, 0);
  const start = number.format(target.vertices - added);
  const parts = [rule.startsWith('gltf') ? `${start} ${kind === 'obj' ? 'Blender vertices' : 'vertices in the file'}` : `${start} points`];
  for (const [cause, n] of target.added) parts.push(`${causeName(cause, uvMaps)} +${number.format(n)}`);
  return parts.join(', ');
}

function meshCard(mesh, kind) {
  const counts = mesh.counts;
  const uvMaps = new Set(counts.targets.unity.added.concat(counts.targets.gltf.added)
    .map(([cause]) => cause).filter((cause) => cause.startsWith('UV:'))).size;
  const rows = TARGETS.map(({ rule, name, also }) => {
    const target = counts.targets[rule];
    const extra = also && counts.targets[also[0]].vertices !== target.vertices
      ? element('span', { class: 'also' }, `${number.format(counts.targets[also[0]].vertices)} ${also[1]}`)
      : null;
    return element('tr', {},
      element('th', { scope: 'row' }, name),
      element('td', { class: 'n' }, number.format(target.vertices), extra),
      element('td', { class: 'why' }, breakdown(rule, target, uvMaps, kind)));
  });
  const shown = mesh.nodes.length > 1 ? `Used by ${mesh.nodes.length} objects: ${mesh.nodes.join(', ')}. Counted once, as engines import it once.` : null;
  const notes = [...mesh.notes];
  if (!counts.exact) notes.push('Tangents could not be built for part of this mesh, so the counts with tangents may be a little low.');
  return element('article', { class: 'mesh' },
    element('h3', {}, mesh.name, element('span', { class: 'tag note' }, kind === 'obj' ? 'object' : 'mesh')),
    element('p', { class: 'facts' },
      element('span', {}, element('b', {}, number.format(counts.triangles)), ' triangles in every engine'),
      element('span', {}, element('b', {}, number.format(counts.blenderVertices)), kind === 'obj' ? ' vertices in Blender' : ' vertices in the file')),
    element('div', { class: 'tablewrap' }, element('table', {},
      element('thead', {}, element('tr', {}, element('th', { scope: 'col' }, 'Target'), element('th', { scope: 'col' }, 'Vertices'), element('th', { scope: 'col' }, 'What adds them'))),
      element('tbody', {}, rows))),
    shown && element('p', { class: 'muted' }, shown),
    notes.length ? element('ul', { class: 'short notes' }, notes.map((note) => element('li', {}, note))) : null);
}

function totals(file) {
  if (file.meshes.length < 2) return null;
  const sum = (rule) => file.meshes.reduce((total, mesh) => total + mesh.counts.targets[rule].vertices, 0);
  const triangles = file.meshes.reduce((total, mesh) => total + mesh.counts.triangles, 0);
  const unity = file.unity ? `${file.unity.estimate ? 'about ' : ''}${number.format(file.unity.vertices)}` : number.format(sum('unity'));
  return [
    element('p', { class: 'total' },
      element('b', {}, `${file.meshes.length} ${file.kind === 'obj' ? 'objects' : 'meshes'}`), ', ',
      `${number.format(triangles)} triangles. Unity ${unity}, Unreal Engine ${number.format(sum('unreal'))}, glTF ${number.format(sum('gltf'))} vertices.`),
    file.unity && element('p', { class: 'muted' },
      'Unity imports an OBJ file as one mesh and joins vertices where objects touch, so its total can be lower than the objects below add up to.'),
  ];
}

function show({ checked, skipped }) {
  results.replaceChildren();
  for (const file of checked) {
    results.append(element('section', { class: 'file', 'aria-label': file.file },
      element('h2', {}, file.file),
      totals(file),
      file.meshes.map((mesh) => meshCard(mesh, file.kind))));
  }
  for (const { file, reason } of skipped) {
    results.append(element('div', { class: 'aside' }, element('p', {}, element('b', {}, file), ': ', reason)));
  }
  const meshes = checked.reduce((n, file) => n + file.meshes.length, 0);
  status.textContent = checked.length
    ? `Counted ${meshes} ${meshes === 1 ? 'mesh' : 'meshes'} in ${checked.length} ${checked.length === 1 ? 'file' : 'files'}.`
    : 'Nothing to count.';
  results.hidden = false;
  if (checked.length) results.querySelector('h2').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}

let worker = null;
function count(files) {
  if (!worker) {
    try {
      worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    } catch {
      worker = false;
    }
  }
  if (!worker) return Promise.resolve(countFiles(files));
  return new Promise((resolve, reject) => {
    worker.onmessage = (event) => (event.data.ok ? resolve(event.data.result) : reject(new Error(event.data.message)));
    worker.onerror = (event) => {
      event.preventDefault();
      worker = false;
      try {
        resolve(countFiles(files));
      } catch (error) {
        reject(error);
      }
    };
    worker.postMessage({ files });
  });
}

async function check(list) {
  const picked = [...list];
  if (!picked.length) return;
  drop.classList.add('busy');
  status.textContent = `Counting ${picked.map((file) => file.name).join(', ')}…`;
  try {
    const files = await Promise.all(picked.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })));
    show(await count(files));
  } catch (error) {
    status.textContent = `Something went wrong while counting: ${error.message}`;
  } finally {
    drop.classList.remove('busy');
  }
}

picker.addEventListener('change', () => check(picker.files));
// Files can be dropped anywhere on the page, not only on the box.
let leaving = null;
window.addEventListener('dragover', (event) => {
  event.preventDefault();
  clearTimeout(leaving);
  drop.classList.add('over');
});
window.addEventListener('dragleave', () => {
  leaving = setTimeout(() => drop.classList.remove('over'), 80);
});
window.addEventListener('drop', (event) => {
  event.preventDefault();
  drop.classList.remove('over');
  if (event.dataTransfer && event.dataTransfer.files.length) check(event.dataTransfer.files);
});
