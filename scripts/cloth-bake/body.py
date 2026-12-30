"""Native triangle BVH for surface contacts and noncoplanar crossings."""
import ctypes as c
import hashlib
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

import numpy as np


def _build():
    src = Path(__file__).resolve().with_suffix('.cpp')
    key = hashlib.blake2s(src.read_bytes(), digest_size=10).hexdigest()
    # Companion and setup pass the resolved cache, including an older one.
    cache = Path(os.environ.get('HUMANOIT_CLOTH_CACHE') or Path(
        os.environ.get('HUMANOIT_HOME') or Path.home() / 'Humanoit') / 'Caches' / 'cloth-native')
    if not cache.is_absolute():
        sys.exit('HUMANOIT_HOME requires an absolute path.')
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    windows = sys.platform == 'win32'
    suffix = '.dll' if windows else '.so'
    dest = cache / f'body-{platform.machine()}-{key}{suffix}'
    if not dest.exists():
        with TemporaryDirectory(dir=cache) as d:
            # MSVC emits .obj, .lib and .exp files alongside its DLL. Keep all
            # of them out of the read-only installed application directory.
            tmp = Path(d) / ('body' + suffix)
            env = None
            if windows and not shutil.which('cl.exe'):
                # Setup installs this pinned compiler from PyPI, so a computer
                # without Visual Studio can still build the library. A fixed
                # CPU target keeps the same rounding on every machine.
                cmd = [sys.executable, '-m', 'ziglang', 'c++', '-target', 'x86_64-windows-gnu',
                       '-shared', '-O3', '-std=c++17', str(src), '-o', str(tmp)]
                env = {**os.environ, 'ZIG_GLOBAL_CACHE_DIR': d, 'ZIG_LOCAL_CACHE_DIR': d}
            elif windows:
                cmd = ['cl.exe', '/nologo', '/std:c++17', '/EHsc', '/O2', '/LD',
                       str(src), '/Fe:' + str(tmp)]
            else:
                cmd = [os.environ.get('CXX', 'c++'), '-O3', '-std=c++17', '-fPIC',
                       '-dynamiclib' if sys.platform == 'darwin' else '-shared',
                       str(src), '-o', str(tmp)]
            subprocess.run(cmd, cwd=d, env=env, check=True, stdout=sys.stderr)
            os.replace(tmp, dest)
    lib = c.CDLL(str(dest))
    p, i, f = c.c_void_p, c.c_int, c.c_float
    for name, params, out in [('create', [p,i,p], p), ('release', [p], None),
                              ('refit', [p,p], None), ('smooth', [p,p,i], None), ('closest', [p,i,p,f,p,p,p], None),
                              ('hits', [p,i,p,p,p], i)]:
        func = getattr(lib, 'bv_' + name)
        func.argtypes = params
        func.restype = out
    return lib


_native = _build()


def mesh(positions, indices):
    if not 9 <= len(positions) <= 3_000_000 or not 3 <= len(indices) <= 6_000_000:
        raise ValueError('Invalid mesh size')
    p = np.asarray(positions, dtype=np.float32).reshape(-1, 3)
    f = np.asarray(indices).reshape(-1, 3)
    if not np.isfinite(p).all() or np.abs(p).max() > 100:
        raise ValueError('Invalid vertex coordinates')
    if not np.issubdtype(f.dtype, np.integer) or f.min() < 0 or f.max() >= len(p):
        raise ValueError('Invalid triangles')
    return np.ascontiguousarray(p), np.ascontiguousarray(f, dtype=np.int32)


class Body:
    _handle = None

    def __init__(self, positions, indices):
        p, f = mesh(positions, indices)
        self._shape = p.shape
        self._handle = _native.bv_create(p.ctypes.data, len(f), f.ctypes.data)
        # Average normals across coincident UV boundaries of the posed body.
        _, inv = np.unique(p, axis=0, return_inverse=True)
        weld = np.ascontiguousarray(inv, dtype=np.int32)
        _native.bv_smooth(self._handle, weld.ctypes.data, len(weld))

    def refit(self, points):
        p = np.ascontiguousarray(points, dtype=np.float32)
        if p.shape != self._shape or not np.isfinite(p).all():
            raise ValueError('Invalid body motion')
        _native.bv_refit(self._handle, p.ctypes.data)

    def __del__(self):
        if self._handle:
            _native.bv_release(self._handle)

    def closest(self, points, radius=.04):
        points = np.ascontiguousarray(points, dtype=np.float32)
        gap = np.empty(len(points), np.float32)
        foot = np.empty_like(points)
        normal = np.empty_like(points)
        _native.bv_closest(self._handle, len(points), points.ctypes.data, radius,
                           gap.ctypes.data, foot.ctypes.data, normal.ctypes.data)
        return gap, foot, normal

    def crossings(self, p, f):
        p = np.ascontiguousarray(p, dtype=np.float32)
        f = np.ascontiguousarray(f, dtype=np.int32)
        data = c.POINTER(c.c_int32)()
        n = _native.bv_hits(self._handle, len(f), p.ctypes.data, f.ctypes.data, c.byref(data))
        if not n:
            return np.empty(0, np.int32)
        return np.ctypeslib.as_array(data, shape=(n, 2))[:, 0].copy()
