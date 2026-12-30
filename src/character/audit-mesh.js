// Audits a quad mesh: passes only if it is a closed, oriented, connected genus-0 manifold.
// n: vertex count; quads: flat array-like of vertex indices, four per face.
// Throws an Error with a short message on the first defect; returns counts on success.

const next = (c) => ((c & 3) === 3 ? c - 3 : c + 1); // next corner in the same face
const prev = (c) => ((c & 3) === 0 ? c + 3 : c - 1); // previous corner in the same face

export function auditMesh(n, quads) {
  const fail = (msg) => { throw new Error(`auditMesh: ${msg}`); };

  // Edge keys are u * n + v, so n * n must stay a safe integer.
  if (!Number.isInteger(n) || n < 1 || n > 94906265) fail(`bad vertex count ${n}`);
  const corners = quads?.length;
  if (!(corners > 0) || corners % 4 !== 0) fail(`quad array length ${corners} is not a positive multiple of 4`);

  const faces = corners / 4;
  const halfEdge = new Map();             // u * n + v -> corner where the edge u->v starts
  const seenFaces = new Set();            // sorted vertex sets
  const degree = new Uint32Array(n);      // faces around each vertex
  const cornerAt = new Uint32Array(n);    // one corner located at each vertex
  const twin = new Uint32Array(corners);  // corner starting the opposite half-edge

  // Pass 1: per-face checks, and each directed edge may appear only once.
  for (let f = 0; f < faces; f++) {
    const c = 4 * f;
    const q = [quads[c], quads[c + 1], quads[c + 2], quads[c + 3]];
    for (const v of q) {
      if (!Number.isInteger(v) || v < 0 || v >= n) fail(`face ${f} has invalid index ${v}`);
    }
    if (new Set(q).size < 4) fail(`face ${f} repeats a corner: [${q}]`);
    const key = [...q].sort((a, b) => a - b).join();
    if (seenFaces.has(key)) fail(`face ${f} duplicates an earlier face: [${q}]`);
    seenFaces.add(key);

    for (let k = 0; k < 4; k++) {
      const u = q[k], v = q[(k + 1) & 3], e = u * n + v;
      if (halfEdge.has(e)) {
        const g = halfEdge.get(e) >>> 2;
        fail(`edge ${u}->${v} used twice in the same direction (faces ${g} and ${f}): non-manifold or flipped`);
      }
      halfEdge.set(e, c + k);
      degree[u]++;
      cornerAt[u] = c + k;
    }
  }

  // Pass 2: every half-edge needs an opposite one, otherwise the edge is on a boundary.
  for (let c = 0; c < corners; c++) {
    const u = quads[c], v = quads[next(c)];
    const t = halfEdge.get(v * n + u);
    if (t === undefined) fail(`boundary edge ${u}-${v} (face ${c >>> 2})`);
    twin[c] = t;
  }

  // Pass 3: rotating around a vertex must visit all of its faces in one cycle.
  for (let v = 0; v < n; v++) {
    if (degree[v] === 0) fail(`vertex ${v} is unused`);
    let c = cornerAt[v], fan = 0;
    do { c = twin[prev(c)]; fan++; } while (c !== cornerAt[v]);
    if (fan !== degree[v]) fail(`bowtie at vertex ${v}: one fan has ${fan} of its ${degree[v]} faces`);
  }

  // Pass 4: flood fill across shared edges must reach every face.
  const visited = new Uint8Array(faces);
  const stack = [0];
  visited[0] = 1;
  while (stack.length > 0) {
    const c = 4 * stack.pop();
    for (let k = 0; k < 4; k++) {
      const g = twin[c + k] >>> 2;
      if (!visited[g]) { visited[g] = 1; stack.push(g); }
    }
  }
  const lost = visited.indexOf(0);
  if (lost >= 0) fail(`disconnected: face ${lost} (vertex ${quads[4 * lost]}) is unreachable from face 0`);

  // Genus 0 means V - E + F = 2; every edge is shared by exactly two quads.
  const edges = corners / 2;
  const euler = n - edges + faces;
  if (euler !== 2) fail(`Euler number is ${euler}, expected 2 (V=${n}, E=${edges}, F=${faces})`);

  return { vertices: n, edges, faces, euler };
}
