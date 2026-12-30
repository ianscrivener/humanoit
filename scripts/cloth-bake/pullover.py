"""NeDO patterns for the crew knit and hooded pullover.

The render mesh has split UV seams, decorative trim, and doubled edges.
Sample the outer sheet and join the actual sewing lines by index. In a
relaxed pose a sleeve and the side of a pullover can be closer than two
courses of the same rib, so a spatial weld would sew the arm to the body.
"""
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from body import Body


def span(start, stop, intervals):
    return np.rint(np.linspace(start, stop, intervals + 1)).astype('i4')


def swept_folds(poses, solved, faces, minimum):
    """Find cells which could turn inside out between two stored keys.

    Edges move linearly, so each unnormalized normal is quadratic. The
    signed area test against the moving cut is quartic. A polynomial with
    nonnegative Bernstein coefficients cannot go negative inside the
    interval. Only examine the remaining cells during projection.
    """
    def normals(p):
        a, b, c = p[faces].transpose(1, 0, 2)
        return np.cross(b-a, c-a)

    def dot(u, v):
        return np.einsum('ij,ij->i', u, v)

    selected = np.zeros(len(faces), bool)
    a = normals(poses[-1])
    x = normals(solved[-1]) - minimum*a
    for i in range(len(poses)):
        # a,b,c are Bernstein controls of the posed normal. x,y,z are
        # controls of the draped normal minus the minimum allowed area.
        c = normals(poses[i])
        z = normals(solved[i]) - minimum*c
        b = 2*normals(.5*(poses[i-1]+poses[i])) - .5*(a+c)
        y = 2*normals(.5*(solved[i-1]+solved[i])) - .5*(x+z) - minimum*b
        selected |= ((dot(a, x) < 0) | (dot(a, y)+dot(b, x) < 0)
                     | (dot(a, z)+4*dot(b, y)+dot(c, x) < 0)
                     | (dot(b, z)+dot(c, y) < 0))
        a, x = c, z
    return selected


class Pullover:
    def __init__(self, kind, p, regions):
        self.panels, self.seams = [], []
        self.regions = regions
        if kind == 'knitCrew':
            self.materials = ('body', 'sleeves', 'cuffs', 'welt', 'neck')
            self.crew()
        elif kind == 'hoodie':
            self.materials = ('body', 'sleeves', 'ribbing', 'hood')
            self.hoodie()
        else:
            raise ValueError('Unknown pullover')

        # Close corners shared by three or more panels transitively, retaining
        # original sample ids for transporting the pattern during motion.
        i, j = np.concatenate(self.seams, axis=1)
        graph = coo_matrix((np.ones(len(i)), (i, j)), shape=(len(p), len(p)))
        _, weld = connected_components(graph, directed=False)
        self.sewn = weld
        ids, triangles, zones, grip = [], [], [], []
        for grid, material, reverse, hold in self.panels:
            ids.extend(grid.ravel())
            a, b = grid[:-1, :-1].ravel(), grid[:-1, 1:].ravel()
            c, d = grid[1:, :-1].ravel(), grid[1:, 1:].ravel()
            f = np.vstack([np.c_[a, b, d], np.c_[a, d, c]])
            triangles.append(f[:, ::-1] if reverse else f)
            zones.extend([material] * grid.size)
            grip.extend(hold.ravel())
        used, first = np.unique(weld[ids], return_index=True)
        self.ids = np.asarray(ids)[first]
        self.zones = np.asarray(zones)[first]
        self.grip = np.asarray(grip, 'f4')[first]
        self.rest = p[self.ids]
        self.faces = np.searchsorted(used, weld[np.vstack(triangles)]).astype('i4')
        a, b, c = self.rest[self.faces].transpose(1, 0, 2)
        area = np.linalg.norm(np.cross(b-a, c-a), axis=1)
        if area.min() < 1e-8:
            raise ValueError('Collapsed pullover panel')

    def group(self, key, *shape):
        if key not in self.regions:
            raise ValueError(f'Missing {key} pullover grid')
        ids = np.unique(self.regions[key])
        if key == 'ribbing':
            # The cuff/hem edge tapes follow the four main panel blocks.
            ids = ids[ids < 4*(91*45 + 11*45 + 105*33 + 11*33)]
        if key == 'hood':
            # Each half starts with the lining and folded outer panel.
            # Rolled piping and eyelet trim follow the opening.
            blocks = np.split(ids, np.flatnonzero(np.diff(ids) > 1) + 1)
            ids = np.asarray([block[:53*35] for block in blocks if len(block) >= 53*35]).ravel()
        if len(ids) != np.prod(shape):
            raise ValueError(f'Unexpected {key} pullover grid')
        return ids.reshape(shape)

    def sew(self, a, b):
        self.seams.append(np.stack([a.ravel(), b.ravel()]))

    def panel(self, grid, rows, cols, material, reverse, hold=0):
        # Elastic support at the hip fades out toward the armhole. The
        # dropped shoulder and sleeve are free to settle onto the wearer.
        if material == 'body':
            hold = (1 - rows[:, None] / rows[-1])**6
            if 'welt' in self.materials and not reverse:
                # The knit stretches across the front at armscye height.
                # Carry some of the load across that span without fixing
                # the shoulder seam or preventing slack above the welt.
                x = (cols - 80) / 59
                y = (rows[:, None] - 62) / 25
                hold = hold + .13*np.exp(-x**4 - y**4)
        zone = self.materials.index(material)
        self.panels.append((grid[np.ix_(rows, cols)], zone, reverse,
                            np.broadcast_to(hold, (len(rows), len(cols)))))

    def crew(self):
        # knitCrew.js. Every sleeve has one UV split at the underarm.
        b = self.group('body', 2, 99, 161)
        s = self.group('sleeves', 2, 88, 77)
        w = self.group('welt', 2, 13, 161)
        c = self.group('cuffs', 2, 13, 77)
        n = self.group('neck', 2, 13, 45)
        self.sew(b[0, :61, [0, -1]], b[1, :61, [0, -1]])
        self.sew(b[0, -1, :59], b[1, -1, :59])
        self.sew(b[0, -1, 102:], b[1, -1, 102:])
        self.sew(b[:, -1, 58:103], n[:, 0])
        self.sew(b[:, 0], w[:, -1])
        self.sew(s[:, -1], c[:, -1])
        for grid in (n, w):
            self.sew(grid[0, :, [0, -1]], grid[1, :, [0, -1]])
        for grid in (s, c):
            self.sew(grid[:, :, 0], grid[:, :, -1])
        arm = span(0, 38, 11)
        rows = np.r_[span(0, 60, 15)[:-1], 60 + arm]
        neck = span(0, 44, 16)
        side = span(0, 58, 15)[:-1]
        cols = np.r_[side, 58 + neck, 160 - side[::-1]]
        around = np.r_[arm, 76 - arm[-2::-1]]
        # Only the outside of the welt and cuffs carries loads. The turned
        # edge and its lining follow this sheet during transfer.
        fold = [4, 7, 9, 12]
        for i, edge in enumerate((0, -1)):
            self.sew(b[0, 60:, edge], s[i, 0, :39])
            self.sew(b[1, 60:, edge], s[i, 0, 76:37:-1])
            self.panel(b[i], rows, cols, 'body', i == 0)
            self.panel(w[i], fold, cols, 'welt', i == 0, hold=1)
            self.panel(n[i], [0, 4, 7], neck, 'neck', i == 0)
            self.panel(s[i], span(0, 87, 22), around, 'sleeves', i == 0)
            self.panel(c[i], fold[::-1], around, 'cuffs', i == 0)

    def hoodie(self):
        # hoodie.js. Left/right halves, each with a front and a back.
        b = self.group('body', 2, 2, 91, 45)
        s = self.group('sleeves', 2, 2, 105, 33)
        rib = self.group('ribbing', 2, 2, 11*(45+33))
        w = rib[:, :, :11*45].reshape(2, 2, 11, 45)
        c = rib[:, :, 11*45:].reshape(2, 2, 11, 33)
        self.sew(b[:, 0, :59, -1], b[:, 1, :59, -1])
        self.sew(b[:, 0, -1, 17:], b[:, 1, -1, 17:])
        self.sew(b[:, :, 58:, -1], s[:, :, 0])
        self.sew(b[:, :, 0], w[:, :, -1])
        self.sew(s[:, :, -1], c[:, :, 0])
        self.sew(w[:, 0, :, -1], w[:, 1, :, -1])
        for grid in (b, w):
            self.sew(grid[0, :, :, 0], grid[1, :, :, 0])
        for grid in (s, c):
            self.sew(grid[:, 0, :, [0, -1]], grid[:, 1, :, [0, -1]])
        arm = span(0, 32, 9)
        rows = np.r_[span(0, 58, 14)[:-1], 58 + arm]
        neck = span(0, 17, 6)
        cols = np.r_[neck[:-1], span(17, 44, 9)]
        for i, j in np.ndindex(2, 2):
            reverse = i == j
            self.panel(b[i, j], rows, cols, 'body', reverse)
            self.panel(w[i, j], [0, 5, 10], cols, 'ribbing', reverse, hold=1)
            self.panel(s[i, j], span(0, 104, 23), arm, 'sleeves', not reverse)
            self.panel(c[i, j], [0, 5, 10], arm, 'ribbing', not reverse)

        # The hood folds back on itself behind the neck. Gravity acts on
        # both sheets. Join the centre back, leaving the overlapping
        # drawstring channels independent at the front.
        hood = self.group('hood', 2, 53, 35)
        self.sew(b[:, 0, -1, :18], hood[:, 0, :18])
        self.sew(b[:, 1, -1, :18], hood[:, 0, 34:16:-1])
        self.sew(hood[0, :, -1], hood[1, :, -1])
        around = np.r_[neck, 34 - neck[-2::-1]]
        fold = [0, 5, 9, 13, 19, 25, 28, 34, 39, 44, 49, 52]
        for i in range(2):
            self.panel(hood[i], fold, around, 'hood', i == 0)

    def proxy(self):
        return self.rest, self.faces, self.zones, self.grip

    def pins(self, manual):
        # A pin on a UV split fixes both sides of the stitch.
        return np.isin(self.sewn, self.sewn[manual])

    def members(self, labels):
        if getattr(self, '_member_order', None) is None:
            self._member_order = np.argsort(self.sewn, kind='stable')
            self._member_start = np.searchsorted(self.sewn[self._member_order], np.arange(self.sewn.max()+2))
        start, end = self._member_start[labels], self._member_start[labels+1]
        size = end-start
        offset = np.repeat(start-np.cumsum(size)+size, size)
        return np.sort(self._member_order[offset+np.arange(size.sum())])

    def preserve_faces(self, p, q, faces, body, margin, fixed, packed=False):
        """Keep small turned edges from inverting during contact projection.

        Use a signed-area constraint in the *current posed* cut, so that
        wearer motion itself does not look like a foldover. Share corrections
        along stitches, sliding tangentially at loaded contacts.
        """
        a, b, c = p[faces].transpose(1, 0, 2)
        reference = np.cross(b-a, c-a)
        area = np.linalg.norm(reference, axis=1)
        reference /= np.maximum(area, 1e-15)[:, None]
        active = np.arange(len(faces))
        incident = None
        step = .0007
        for _ in range(64):
            a, b, c = q[faces[active]].transpose(1, 0, 2)
            n = reference[active]
            signed = np.einsum('ij,ij->i', np.cross(b-a, c-a), n)
            limit = .15*area[active]
            if packed:
                # Rounding each coordinate to 0.01 mm may move a corner up
                # to 8.7 microns. Allow for that loss on very narrow strips.
                perimeter = sum(np.linalg.norm(e, axis=1) for e in (b-c, c-a, a-b))
                limit = np.maximum(limit, .000009*perimeter)
            bad = (signed < limit) & (area[active] > 1e-9)
            if not bad.any():
                break
            cells = faces[active[bad]]
            a, b, c = a[bad], b[bad], c[bad]
            grad = np.cross(np.stack([b-c, c-a, a-b], axis=1), n[bad, None])
            gap, _, outward = body.closest(q[cells.ravel()])
            outward = outward.reshape(grad.shape)
            inward = np.minimum(0, np.einsum('ijk,ijk->ij', grad, outward))
            grad -= outward * (inward * (gap.reshape(-1, 3) < margin+step))[:, :, None]
            grad[fixed[cells]] = 0
            norm = np.einsum('ijk,ijk->i', grad, grad)
            scale = (1.65*limit[bad]-signed[bad]) / np.maximum(norm, 1e-15)
            push = grad * scale[:, None, None]
            push *= np.minimum(1, step / np.maximum(1e-10, np.linalg.norm(push, axis=2)))[:, :, None]
            labels, inverse = np.unique(self.sewn[cells.ravel()], return_inverse=True)
            count = np.bincount(inverse)
            move = np.zeros((len(labels), 3), q.dtype)
            np.add.at(move, inverse, push.reshape(-1, 3))
            changed = self.members(labels)
            changed = changed[~fixed[changed]]
            if not len(changed):
                break
            slot = np.searchsorted(labels, self.sewn[changed])
            ids = labels[slot]
            q[changed] += move[slot] / count[slot, None]
            gap, _, outward = body.closest(q[changed])
            q[changed] += outward * np.maximum(0, margin-gap)[:, None]
            # Several nearly parallel slivers can share an underarm fold.
            # Iterate that neighbourhood to convergence without scanning
            # the whole garment again. Include the opposite side of a seam.
            if incident is None:
                row = self.sewn[faces.ravel()]
                col = np.repeat(np.arange(len(faces)), 3)
                incident = coo_matrix((np.ones(len(row), 'i1'), (row, col))).tocsr()
            active = np.unique(incident[ids].indices)

    def preserve_motion(self, poses, solved, faces):
        """Project narrow folds on both sides of an interpolated sample.

        Individually sound keys can cross through a fold in between. Work
        in the 10 Hz trajectory itself, so playback needs no new key data.
        Keep the neighbouring faces in the test and share motion across UV
        splits. The caller rechecks the resulting keys against all layers.
        """
        minimum = .1
        risk = swept_folds(poses, solved, faces, minimum)
        if not risk.any():
            return
        labels = np.unique(self.sewn[faces[risk]])
        free = np.isin(self.sewn, labels)
        ring = faces[free[faces].any(axis=1)]
        ids, cells = np.unique(ring, return_inverse=True)
        cells = cells.reshape(-1, 3)
        # The last slot is the unmoving outer edge of the neighbourhood.
        slots = np.searchsorted(labels, self.sewn[ids])
        slots[~free[ids]] = len(labels)
        groups = slots[cells]
        count, width = len(poses), len(labels)+1
        shift = np.zeros((count, width, 3), 'f4')
        changed = np.ones((count, width), bool)
        source, initial = poses[:, ids], solved[:, ids]
        current = initial

        for step in range(128):
            # Check up to 120 Hz. For near-collinear cuts below the input
            # precision, prioritize the actual 30 and 60 Hz playback times.
            subdivisions = 12 if step < 48 else 6
            fractions = np.arange(subdivisions, dtype='f4') / subdivisions
            touched = changed[:, groups].any(axis=2)
            keys, rows = np.nonzero(touched | np.roll(touched, -1, axis=0))

            def triangles(v):
                start = v[keys[:, None], cells[rows]]
                end = v[((keys+1) % count)[:, None], cells[rows]]
                return (start[:, None] + fractions[None, :, None, None]
                        * (end-start)[:, None]).transpose(2, 0, 1, 3)

            a, b, c = triangles(source)
            n = np.cross(b-a, c-a)
            area = np.linalg.norm(n, axis=2)
            n /= np.maximum(area, 1e-15)[:, :, None]
            a, b, c = triangles(current)
            signed = np.einsum('ijk,ijk->ij', n, np.cross(b-a, c-a))
            i, j = np.nonzero((area > 1e-9) & (signed < minimum*area))
            if not len(i):
                break

            # Differentiate the signed area through linear interpolation.
            # Move each endpoint in proportion to its contribution.
            k, t, group = keys[i], fractions[j], groups[rows[i]]
            a, b, c = a[i, j], b[i, j], c[i, j]
            grad = np.cross(np.stack([b-c, c-a, a-b], axis=1), n[i, j, None])
            grad[group == len(labels)] = 0
            norm = np.einsum('ijk,ijk->i', grad, grad) * ((1-t)**2 + t**2)
            scale = (.23*area[i, j]-signed[i, j])/np.maximum(norm, 1e-15)
            push = grad * scale[:, None, None]
            delta = np.zeros((count*width, 3), 'f4')
            weight = np.zeros(count*width, 'i4')
            for frame, factor in ((k, 1-t), ((k+1) % count, t)):
                index = frame[:, None]*width + group
                np.add.at(delta, index.ravel(), (push*factor[:, None, None]).reshape(-1, 3))
                np.add.at(weight, index[factor > 0].ravel(), 1)
            changed = weight.reshape(count, width) > 0
            changed[:, -1] = False
            delta /= np.maximum(weight[:, None], 1)
            shift += delta.reshape(shift.shape)
            # Limit the entire correction to the same submillimetre scale
            # as a single contact step, even with competing constraints.
            length = np.linalg.norm(shift, axis=2)
            shift *= np.minimum(1, .0007/np.maximum(length, 1e-10))[:, :, None]
            current = initial + shift[:, slots]
        solved[:, ids] = current

    def support(self):
        rate = np.where(self.zones == 0, 15., 9.)
        if 'hood' in self.materials:
            rate[self.zones == self.materials.index('hood')] = 22.
        else:
            rate[self.zones == self.materials.index('neck')] = 18.
            # A doubled knit cuff clings at the wrist even where the wrist
            # bones no longer directly support the upper side of the ring.
            rate[self.zones == self.materials.index('cuffs')] = 55.
        # The doubled wool welt grips the hip over a skirt. The narrower
        # sweatshirt band has considerably less pretension.
        grip = 68. if 'welt' in self.materials else 31.
        return (rate + grip*self.grip).astype('f4')


class Supports:
    """One-way wearer contacts, including already fitted lower garments."""
    def __init__(self, skin, layers, decode=None):
        if not isinstance(layers, list) or len(layers) > 8:
            raise ValueError('Invalid pullover supports')
        self.skin = skin
        self.cloth, self.poses, self.bounds, self.centres = [], [], [], []
        self.support_crossings = 0
        for layer in layers:
            if decode is None:
                frames = np.asarray(layer['positions'], 'f4').reshape(1, -1, 3)
            else:
                frames = decode(layer['motion'])
                self.poses.append(frames)
            self.cloth.append(Body(frames[0].ravel(), layer['indices']))
            centres = (frames.min(axis=1) + frames.max(axis=1)) * .5
            self.centres.append(centres)
            heights = frames[:, :, 1]
            self.bounds.append((heights.min() - .022, heights.max() + .022))
        self.centres_now = [c[0] for c in self.centres]

    def refit(self, points, a, b, t):
        self.skin.refit(points)
        for i, (tree, frames) in enumerate(zip(self.cloth, self.poses)):
            tree.refit(frames[a] + t * (frames[b] - frames[a]))
            c = self.centres[i]
            self.centres_now[i] = c[a] + t * (c[b] - c[a])

    def closest(self, points):
        # NeDO takes one obstacle per sample. Use the limiting contact at
        # this substep, then revisit both layers during clearance recovery.
        gap, point, normal = self.skin.closest(points)
        for tree, (lo, hi), centre in zip(self.cloth, self.bounds, self.centres_now):
            # Avoid querying a skirt for every eyelet and collar stitch.
            ids = np.flatnonzero((points[:, 1] >= lo) & (points[:, 1] <= hi))
            if not len(ids):
                continue
            # A finite contact patch spans the narrow channels between
            # pleats. Point contacts there can pull neighbouring vertices
            # to opposite sides of a ridge, driving the face through it.
            # Roll a 6 mm sphere on the outside of the lower garment.
            axis = points[ids] - centre
            axis[:, 1] = 0
            distance = np.linalg.norm(axis, axis=1)
            radius = np.minimum(.006, distance)
            axis *= (radius / np.maximum(1e-8, distance))[:, None]
            d, _, n = tree.closest(points[ids] + axis, .028)
            active = (d < .028) & (d - radius < gap[ids])
            ids = ids[active]
            gap[ids] = d[active] - radius[active]
            point[ids] = points[ids] - gap[ids, None]*n[active]
            normal[ids] = n[active]
        return gap, point, normal

    def crossings(self, p, f):
        for tree in self.cloth:
            hits = tree.crossings(p, f)
            self.support_crossings += len(hits)
            if len(hits):
                raise ValueError(f'Bake rejected, {len(hits)} lower garment crossings')
        return self.skin.crossings(p, f)
