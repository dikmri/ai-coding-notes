# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.2.6", "scipy==1.15.3", "scikit-image==0.25.2", "Pillow==11.3.0"]
# ///
"""Turn the three calibrated sheet views into a rounded, textured visual hull."""

import argparse
import base64
import io
import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from skimage.measure import marching_cubes


ROOT = Path(__file__).resolve().parents[1]
HEIGHT = 3.0
ROWS = 176
MAX_VERTICES = 33_000
SPACING = HEIGHT / ROWS
PAD = 5
CROSS = ndi.generate_binary_structure(2, 1)


@dataclass
class View:
    rgb: np.ndarray
    mask: np.ndarray
    left: int
    top: int
    axis: int
    floor: int
    scale: float

    def world_bounds(self):
        columns = np.flatnonzero(self.mask.any(axis=0)) + self.left - self.axis
        return columns[0] * self.scale, columns[-1] * self.scale

    def silhouette(self, u, y):
        yy, xx = np.broadcast_arrays(
            (self.floor - self.top - y / self.scale)[:, None],
            ((self.axis - self.left) + u / self.scale)[None, :],
        )
        native = distance_field(self.mask) * (self.scale / SPACING)
        return ndi.map_coordinates(native, [yy, xx], order=1, cval=-PAD)

    def texture(self, u, y, floor_offset):
        bounds = [float(u.min() - 2 * SPACING), float(y.min() - 2 * SPACING),
                  float(u.max() + 2 * SPACING), float(y.max() + 2 * SPACING)]
        left, bottom, right, top = bounds
        width = round((right - left) / self.scale)
        height = round((top - bottom) / self.scale)
        sx, sy = (right - left) / (width * self.scale), (top - bottom) / (height * self.scale)
        # Paint out the background before any resizing. Even outside the crop,
        # texture samples use nearby foreground rather than a blank canvas.
        # Extrapolate from one pixel inside the antialiased contour instead of
        # stretching the white/black background mixed into outline pixels.
        interior = ndi.binary_erosion(self.mask, CROSS)
        near = ndi.distance_transform_edt(~interior, return_distances=False, return_indices=True)
        padded = Image.fromarray(self.rgb[tuple(near)])
        ox = self.axis - self.left + left / self.scale + 0.5
        oy = self.floor - self.top - (top + floor_offset) / self.scale + 0.5
        extend = (max(0, int(np.ceil(-ox)) + 1), max(0, int(np.ceil(-oy)) + 1),
                  max(0, int(np.ceil(ox + sx * width - padded.width)) + 1),
                  max(0, int(np.ceil(oy + sy * height - padded.height)) + 1))
        if any(extend):
            l, t, r, b = extend
            padded = Image.fromarray(np.pad(np.asarray(padded), ((t, b), (l, r), (0, 0)), mode="edge"))
            ox, oy = ox + l, oy + t
        img = padded.transform((width, height), Image.Transform.AFFINE,
                               (sx, 0, ox, 0, sy, oy), Image.Resampling.BILINEAR)
        buf = io.BytesIO()
        img.save(buf, format="WEBP", quality=88, method=6)
        return {"src": "data:image/webp;base64," + pack(buf.getvalue()), "bounds": bounds}


def distance_field(mask):
    # Pad explicitly: a crop can end exactly at a sole or wingtip.
    padded = np.pad(mask, 1)
    inside = ndi.distance_transform_edt(padded)
    outside = ndi.distance_transform_edt(~padded)
    return (inside - outside - np.where(padded, 0.5, -0.5))[1:-1, 1:-1].astype(np.float32)


def extract_view(sheet, spec, dark, shadow):
    left, top, right, bottom = spec["rect"]
    rgb = sheet[top:bottom, left:right]
    y, x = np.ogrid[top:bottom, left:right]
    border = np.concatenate([rgb[0], rgb[:, 0], rgb[:, -1]])
    background = np.quantile(border, 0.2 if dark else 0.8, axis=0).astype(np.int16)
    contrast = np.max(np.abs(rgb.astype(np.int16) - background), axis=-1)

    allowed = (y >= spec["top"] - 1) & (y <= spec["floor"])
    for direction, knots in spec.get("boundary", {}).items():
        edge = np.interp(y, *np.asarray(knots).T)
        allowed = allowed & ((x >= edge) if direction == "left" else (x < edge))
    for l, t, r, b in spec.get("exclude", []):
        allowed = allowed & ~((x >= l) & (x < r) & (y >= t) & (y < b))
    threshold = 20 if dark else np.where(shadow & (y >= spec["floor"] - 10), 39, 26)
    outline = (contrast >= threshold) & allowed
    closed = ndi.binary_closing(np.pad(outline, 2, mode="edge"), CROSS, iterations=2)[2:-2, 2:-2]
    mask = closed & allowed

    # An outlined white cuff is not a hole; a curl enclosing the unchanged
    # background is. Ignore tiny nearly white WebP pinholes in both cases.
    holes, count = ndi.label(ndi.binary_fill_holes(mask) & ~mask & allowed)
    area = np.bincount(holes.ravel(), minlength=count + 1)
    exact = np.bincount(holes.ravel(), weights=(contrast <= 7).ravel(), minlength=count + 1)
    fill = (area < 68) | (exact < 0.70 * area)
    fill[0] = False
    mask |= fill[holes]

    ids, count = ndi.label(mask, ndi.generate_binary_structure(2, 2))
    pixels = np.bincount(ids.ravel(), minlength=count + 1)
    pixels[0] = 0
    mask = pixels[ids] >= max(18, pixels.max() * 0.001)
    return View(rgb, mask, left, top, spec["axis"], spec["floor"], HEIGHT / (spec["floor"] - spec["top"]))


def grid_between(low, high):
    return np.arange(int(np.floor(low / SPACING)) - PAD,
                     int(np.ceil(high / SPACING)) + PAD + 1, dtype=np.float32) * SPACING


def recurring_silhouette(front, back, photo_y, rules):
    # Two drawings of the same orthographic projection often do not agree.
    # Average minor registration differences and keep a bounded allowance for
    # unilateral details (waist ribbons, hair locks, curved tips).
    disagreement = np.abs(front - back)
    result = np.maximum(front, back) - np.minimum(0.49 * disagreement, 2.0)
    if "front_bias" in rules:
        y_at, strength = np.asarray(rules["front_bias"]).T
        weight = np.interp(photo_y, y_at, strength)[:, None].astype(np.float32)
        result += weight * (front - result)
    return result


def horizontal_radii(signed):
    """Distance from each row-run center, normalized to 1 at its outline."""
    coordinate = 1 + np.maximum(-signed, 0)
    radius = np.ones_like(signed)
    for row, line in enumerate(signed):
        steps = np.flatnonzero(np.diff(np.r_[False, line > 0, False]))
        for start, end in steps.reshape(-1, 2):
            begin = start - line[start] / (line[start] - line[start - 1])
            last = end - 1 + line[end - 1] / (line[end - 1] - line[end])
            middle = (begin + last) * 0.5
            half_width = (last - begin) * 0.5
            coordinate[row, start:end] = np.abs(np.arange(start, end) - middle) / half_width
            radius[row, start:end] = max(1, half_width)
    return coordinate, radius


def match_views(field, y, x, z, views, rules):
    # Prevent a simple cross-product from, for example, giving each cheek two
    # horns or putting a tail both behind and in line with a leg. Knots are
    # front sheet Y, side sheet X, and the two front sheet X limits.
    front, side, _back = views
    sheet_y = front.floor - y / front.scale
    side_x = (side.axis - z / side.scale)[None, None, :]
    front_x = (front.axis + x / front.scale)[None, :, None]
    for name in ("rear", "fore", "rear_gap"):
        if name not in rules:
            continue
        knots = np.asarray(rules[name], dtype=np.float32)
        depth, low, high = (np.interp(sheet_y, knots[:, 0], knots[:, k]).astype(np.float32)[:, None, None]
                            for k in (1, 2, 3))
        beyond = (side_x - depth) * (side.scale / SPACING)
        outside = np.maximum(low - front_x, front_x - high) * (front.scale / SPACING)
        if name == "fore":
            beyond *= -1
        if name == "rear_gap":
            outside *= -1
        cut = np.minimum(beyond, outside - 0.8)
        np.minimum(field, -cut, out=field)


def weld_seams(field, y, x, z, views, rules):
    front, side, _back = views
    for first, second, width in rules.get("weld", []):
        # Known attachment across projections that disagree along a seam.
        # The radius is in front sheet pixels, the endpoints use sheet Y/X/X.
        points = np.asarray([first, second], dtype=np.float32)
        points[:, 0] = ((front.floor - points[:, 0]) * front.scale - y[0]) / SPACING
        points[:, 1] = ((points[:, 1] - front.axis) * front.scale - x[0]) / SPACING
        points[:, 2] = ((side.axis - points[:, 2]) * side.scale - z[0]) / SPACING
        radius = width * front.scale / SPACING
        low = np.floor(points.min(axis=0) - radius).astype(int).clip(min=0)
        high = np.minimum(np.ceil(points.max(axis=0) + radius).astype(int) + 1, field.shape)
        box = tuple(slice(a, b) for a, b in zip(low, high))
        dx = [a - b for a, b in zip(np.ogrid[box], points[0])]
        direction = points[1] - points[0]
        t = np.clip(sum(a * b for a, b in zip(dx, direction)) / (direction @ direction), 0, 1)
        distance = np.sqrt(sum((a - t * b) ** 2 for a, b in zip(dx, direction)))
        np.maximum(field[box], radius - distance, out=field[box])


def keep_character(field):
    """Keep the main volume, welding meaningful pieces across tiny drawing gaps."""
    ids, count = ndi.label(field >= 0)
    sizes = np.bincount(ids.ravel(), minlength=count + 1)
    sizes[0] = 0
    root = sizes.argmax()
    if not root:
        raise ValueError("no occupied volume")
    if count == 1:
        return
    accepted = ids == root
    slices = ndi.find_objects(ids)
    important = np.flatnonzero(sizes >= 12)
    for piece in sorted(important[important != root], key=sizes.__getitem__, reverse=True):
        region = slices[piece - 1]
        box = tuple(slice(max(0, s.start - 6), min(n, s.stop + 6)) for s, n in zip(region, field.shape))
        if not accepted[box].any():
            continue
        delta, nearest = ndi.distance_transform_edt(~accepted[box], return_indices=True)
        nearby = ids[box] == piece
        a = np.unravel_index(np.argmin(np.where(nearby, delta, np.inf)), nearby.shape)
        if delta[a] > 4.5:
            continue
        b = nearest[(slice(None), *a)]
        # A small capsule, not a single corner-connected line, gives the
        # eventual isosurface a real neck instead of a zero-width contact.
        bridge = np.zeros(nearby.shape, dtype=bool)
        line = np.linspace(a, b, int(np.ceil(delta[a])) * 2 + 1)
        bridge[tuple(np.rint(line).astype(np.intp).T)] = True
        connection = 1.55 - ndi.distance_transform_edt(~bridge)
        field[box] = np.maximum(field[box], connection)
        accepted[box] |= nearby | (connection >= 0)
    field[(field >= 0) & ~accepted] = -0.45


def reconstruct(views, rules):
    front, side, back = views
    fl, fr = front.world_bounds()
    bl, br = back.world_bounds()
    sl, sr = side.world_bounds()
    x = grid_between(min(fl, -br), max(fr, -bl))
    y = grid_between(0, HEIGHT)
    z = grid_between(-sr, -sl)
    projections = [front.silhouette(x, y), side.silhouette(-z, y), back.silhouette(-x, y)]
    lateral = recurring_silhouette(projections[0], projections[2], front.floor - y / front.scale, rules)
    depth = projections[1]
    ux, rx = horizontal_radii(lateral)
    uz, rz = horizontal_radii(depth)

    # Cartesian products of row slices look squared from diagonal angles.
    # A superellipse over each compatible pair retains the reference extrema
    # while carving out the corners between the two observed directions.
    power = 2.15
    total = ux[:, :, None] ** power + uz[:, None, :] ** power
    np.power(total, 1 / power, out=total)
    field = (1 - total) * np.minimum(rx[:, :, None], rz[:, None, :])
    np.minimum(field, lateral[:, :, None] + 0.25, out=field)
    np.minimum(field, depth[:, None, :] + 0.25, out=field)
    match_views(field, y, x, z, views, rules)
    ndi.gaussian_filter(field, (1.42, 1.17, 1.17), output=field)
    field += 0.38
    weld_seams(field, y, x, z, views, rules)
    np.minimum(field, (y / SPACING)[:, None, None], out=field)
    keep_character(field)
    field[0] = field[-1] = -1
    field[:, 0] = field[:, -1] = -1
    field[:, :, 0] = field[:, :, -1] = -1

    # Orthographic rays are occupied iff they intersect a filled lattice cell.
    # Compare against the original masks, before any contradictory-view bias.
    occupied = field > 0
    lateral_raster = occupied.any(axis=2)
    predicted = (lateral_raster, occupied.any(axis=1), lateral_raster)
    iou = []
    for raster, original in zip(predicted, projections):
        target = original > 0
        iou.append(round(np.count_nonzero(raster & target) / np.count_nonzero(raster | target), 4))

    # Marching cubes uses y,x,z. Permuting two axes changes handedness;
    # choose winding by signed volume rather than assuming a library default.
    verts, faces, _, _ = marching_cubes(field, level=0, spacing=(SPACING,) * 3, allow_degenerate=False)
    verts = (verts[:, [1, 0, 2]] + np.array([x[0], y[0], z[0]])).astype(np.float32)
    verts[:, 1] = np.maximum(verts[:, 1], 0)
    a, b, c = (verts[faces[:, k]] for k in range(3))
    volume = np.einsum("ij,ij->", a, np.cross(b, c)) / 6
    if volume < 0:
        faces = faces[:, [0, 2, 1]]
    verts, faces = simplify(verts, faces)
    floor_offset = float(verts[:, 1].min())
    verts[:, 1] -= floor_offset
    validate(verts, faces)
    return verts, faces, iou, floor_offset


def face_normals(verts, faces):
    a, b, c = (verts[faces[:, k]] for k in range(3))
    return np.cross(b - a, c - a)


def edge_owners(faces, count):
    directed = np.concatenate((faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]))
    lo, hi = directed.min(axis=1), directed.max(axis=1)
    keys = lo.astype(np.int64) * count + hi
    order = np.argsort(keys)
    return directed, lo, hi, keys, order


def simplify(verts, faces):
    """Reduce the payload with non-interfering, orientation-safe edge collapses."""
    if len(verts) <= MAX_VERTICES:
        return verts, faces
    normals = face_normals(verts, faces)
    normals /= np.linalg.norm(normals, axis=1)[:, None]
    planes = np.column_stack((normals, -np.einsum("ij,ij->i", normals, verts[faces[:, 0]])))
    quadrics = np.zeros((len(verts), 4, 4), dtype=np.float64)
    face_quadrics = np.einsum("ij,ik->ijk", planes, planes)
    for k in range(3):
        np.add.at(quadrics, faces[:, k], face_quadrics)
    del face_quadrics
    rejected = np.empty(0, dtype=np.int64)

    while len(verts) > MAX_VERTICES:
        count = len(verts)
        _, lo, hi, keys, order = edge_owners(faces, count)
        unique = order[::2]
        a, b = lo[unique], hi[unique]
        edge_keys = keys[unique]
        forbidden = np.isin(edge_keys, rejected)
        q = quadrics[a] + quadrics[b]
        d = verts[b] - verts[a]
        da = np.column_stack((d, np.zeros(len(d))))
        va = np.column_stack((verts[a], np.ones(len(d))))
        qd = np.einsum("ijk,ik->ij", q, da)
        curve = np.einsum("ij,ij->i", da, qd)
        slope = np.einsum("ij,ij->i", va, qd)
        t = np.clip((0.5e-10 - slope) / (np.maximum(curve, 0) + 1e-10), 0, 1)
        position = (verts[a] + t[:, None] * d).astype(verts.dtype)
        at = np.column_stack((position, np.ones(len(d))))
        error = np.einsum("ij,ijk,ik->i", at, q, at)
        # Prefer shorter edges on planar spans; also avoid moving the floor.
        floor = (verts[a, 1] == 0) ^ (verts[b, 1] == 0)
        error += 0.002 * np.einsum("ij,ij->i", d, d) + floor * 0.01
        del q, da, va, qd, at

        # Retain mutually best edges, then pockets whose one-rings do not
        # contain endpoints of higher-priority pockets in this pass.
        error[forbidden] = np.inf
        priority = np.argsort(error)
        rank = np.empty_like(priority)
        rank[priority] = np.arange(len(priority))
        sentinel = len(rank)
        best = np.full(count, sentinel, dtype=np.intp)
        np.minimum.at(best, a, rank)
        np.minimum.at(best, b, rank)
        mutual = ~forbidden & (rank == best[a]) & (rank == best[b])
        local = np.full_like(best, sentinel)
        local[a[mutual]] = local[b[mutual]] = rank[mutual]
        neighbors = local.copy()
        np.minimum.at(neighbors, a, local[b])
        np.minimum.at(neighbors, b, local[a])
        picked = np.flatnonzero(mutual & (rank == neighbors[a]) & (rank == neighbors[b]))
        if not len(picked):
            break

        # Link condition: collapsing an edge in a closed triangulated
        # manifold is legal only if its endpoints share exactly two other
        # neighbors. This rejects collapses across tiny loops.
        graph = coo_matrix((np.ones(len(a), dtype=bool), (a, b)), shape=(count, count)).tocsr()
        graph = graph + graph.T
        offsets = graph.indptr
        degree = np.diff(offsets)
        aa, bb = a[picked], b[picked]
        cols_a = np.arange(degree[aa].max())
        cols_b = np.arange(degree[bb].max())
        adj_a = (offsets[aa, None] + cols_a).clip(max=len(graph.indices) - 1)
        adj_b = (offsets[bb, None] + cols_b).clip(max=len(graph.indices) - 1)
        common = graph.indices[adj_a, None] == graph.indices[adj_b][:, None, :]
        common &= (cols_a < degree[aa, None])[:, :, None]
        common &= (cols_b < degree[bb, None])[:, None, :]
        linked = np.count_nonzero(common, axis=(1, 2)) == 2
        forbidden[picked[~linked]] = True
        picked = picked[linked]

        # Each surviving triangle can belong to at most one selected edge.
        # Reject the whole collapse when any such triangle would flip.
        owner = np.full(count, -1, dtype=np.intp)
        owner[a[picked]] = owner[b[picked]] = picked
        tagged = owner[faces]
        affected = (tagged >= 0).sum(axis=1) == 1
        old = faces[affected]
        changed = verts[old]
        changed[tagged[affected] >= 0] = position[tagged[affected].max(axis=1)]
        original_normal = face_normals(verts, old)
        changed_normal = np.cross(changed[:, 1] - changed[:, 0], changed[:, 2] - changed[:, 0])
        bad = np.einsum("ij,ij->i", original_normal, changed_normal) <= (
            0.2 * np.linalg.norm(original_normal, axis=1) * np.linalg.norm(changed_normal, axis=1))
        forbidden[tagged[affected].max(axis=1)[bad]] = True
        picked = picked[~forbidden[picked]]
        if not len(picked):
            rejected = edge_keys[forbidden]
            continue
        remaining = count - MAX_VERTICES
        if len(picked) > remaining:
            picked = picked[np.argsort(rank[picked])[:remaining]]

        aa, bb = a[picked], b[picked]
        verts[aa] = position[picked]
        quadrics[aa] += quadrics[bb]
        mapping = np.arange(count, dtype=np.int32)
        mapping[bb] = aa
        faces = mapping[faces]
        nondegenerate = (faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 2] != faces[:, 0])
        keep = np.ones(count, dtype=bool)
        keep[bb] = False
        compact = np.cumsum(keep, dtype=np.int32) - 1
        faces = compact[faces[nondegenerate]]
        # Reconsider previously unsafe collapses only when a neighboring
        # endpoint or face has moved.
        nearby = ~keep
        nearby[aa] = True
        changed = nearby.copy()
        np.logical_or.at(changed, a, nearby[b])
        np.logical_or.at(changed, b, nearby[a])
        unchanged = forbidden & ~changed[a] & ~changed[b]
        rejected = compact[a[unchanged]].astype(np.int64) * (count - len(aa)) + compact[b[unchanged]]
        verts, quadrics = verts[keep], quadrics[keep]
    return verts, faces


def validate(verts, faces):
    if not np.isfinite(verts).all() or faces.min() < 0 or faces.max() >= len(verts):
        raise ValueError("invalid positions or indices")
    if len(np.unique(verts, axis=0)) != len(verts):
        raise ValueError("coincident vertices do not share an index")
    normals = face_normals(verts, faces)
    if np.any(np.all(normals == 0, axis=1)):
        raise ValueError("zero-area triangle")
    if np.einsum("ij,ij->", verts[faces[:, 0]], normals) / 6 <= 1e-5:
        raise ValueError("nonpositive signed volume")
    edges, lo, hi, keys, order = edge_owners(faces, len(verts))
    ordered = keys[order]
    forward = (edges[:, 0] == lo)[order]
    if (len(ordered) % 2 or not np.array_equal(ordered[::2], ordered[1::2])
            or np.any(ordered[::2][1:] == ordered[::2][:-1])
            or np.any(forward[::2] == forward[1::2])):
        raise ValueError("mesh is not closed and consistently oriented")
    # Verify the actual welded mesh, not just the input voxel component.
    a, b = lo[order[::2]], hi[order[::2]]
    graph = coo_matrix((np.ones(len(a), dtype=bool), (a, b)), shape=(len(verts), len(verts))).tocsr()
    links = connected_components(graph, directed=False, return_labels=False)
    if links != 1:
        raise ValueError(f"mesh has {links} disconnected surfaces")


def pack(data):
    return base64.b64encode(data).decode("ascii")


def generate(name, study):
    sheet = np.asarray(Image.open(ROOT / "references" / f"{name}.webp").convert("RGB"))
    views = [extract_view(sheet, spec, study["background"] == "dark", study.get("floor_shadow", False))
             for spec in study["views"]]
    verts, faces, iou, floor_offset = reconstruct(views, study.get("volume", {}))
    x, y, z = verts.T
    model = {
        "positions": pack(verts.astype("<f4", copy=False).tobytes()),
        "indices": pack(faces.astype("<u4", copy=False).tobytes()),
        "views": [view.texture(u, y, floor_offset) for view, u in zip(views, (x, -z, -x))],
        "stats": {"vertices": len(verts), "triangles": len(faces), "iou": iou},
    }
    path = ROOT / "assets" / f"{name}.js"
    payload = json.dumps(model, separators=(",", ":"))
    path.write_text(
        f"// {study['title']} — {study['credit']}\n"
        f"// Source: {study['source']}\n"
        "// Adaptation: aligned masks / rounded volume mesh / projected color; "
        "CC BY-NC-SA 4.0 https://creativecommons.org/licenses/by-nc-sa/4.0/\n"
        f"globalThis.MASCOT_ASSETS ??= {{}};\nglobalThis.MASCOT_ASSETS[{json.dumps(name)}] = {payload};\n",
        encoding="utf-8",
    )
    print(f"{name}: {len(verts):,} vertices, {len(faces):,} triangles, IoU {iou}, {path.stat().st_size:,} B", flush=True)


def main():
    studies = json.loads((ROOT / "references" / "studies.json").read_text())
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("study", metavar="STUDY", nargs="*", help="one or more of " + ", ".join(studies))
    args = parser.parse_args()
    (ROOT / "assets").mkdir(exist_ok=True)
    for name in args.study or studies:
        if name not in studies:
            parser.error(f"unknown study {name!r}")
        generate(name, studies[name])


if __name__ == "__main__":
    main()
