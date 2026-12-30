"""Synthetic regressions for photo ownership and project encoding."""

import base64
import unittest

import numpy as np
from visibility import density, ownership, pack, ray_hits


class VisibilityTest(unittest.TestCase):
    def test_occlusion_uses_perspective_depth(self):
        triangle = np.array([[0, 0, 1], [4, 0, 2], [0, 4, 4]], float)
        z = 1 / (0.5 + 0.25 / 2 + 0.25 / 4)
        points = np.array([[1, 1, z], [1, 1, z + 1], [5, 5, z], [0, 0, 1]])
        actual = ray_hits(
            np.vstack([triangle, triangle + [0, 0, 1]]),
            np.arange(6).reshape(-1, 3),
            points,
        )
        np.testing.assert_array_equal(actual, [True, False, False, True])

    def test_unknown_is_distinct_from_bare_and_mirroring_never_wins(self):
        front = np.array([1, 1, 0, 0, 1], bool)
        side = np.array([0, 0, 0, 0, 1], bool)
        owner = ownership(
            front,
            side,
            np.full(5, 0.5),
            np.ones(5),
            np.arange(4),
            np.full(4, 4),
            np.array([0.1, 0.2, 1, 5]),
        )
        np.testing.assert_array_equal(owner, [1, 1, 3, 0, 2])
        for missing in [0, 1, np.nan]:
            values = density(
                owner,
                np.array([False, True, False, False, True]),
                np.array([True, True, True, False, False]),
                np.where(front, 0.8, missing),
                np.array([missing, missing, 0.6, missing, 0.9]),
            )
            np.testing.assert_allclose(values, [0, 0.8, 0.6, np.nan, 0])

    def test_order_chunk_limit_and_threshold_round_trip(self):
        roots = np.zeros((4096, 9))
        roots[:, 0] = np.arange(len(roots))[::-1] * 8192
        roots[:, 8] = 0.9
        prob = np.tile([0, 0.45, 0.45000001, 1], 1024)
        field = pack(roots, prob, np.zeros_like(prob))
        self.assertTrue(all(len(s) <= 2048 for s in field["data"]))
        rows = np.frombuffer(
            base64.b64decode("".join(field["data"])),
            dtype=[("id", "<u4"), ("p", "<u2"), ("v", "u1")],
        )
        self.assertTrue((rows["id"][1:] > rows["id"][:-1]).all())
        self.assertEqual(
            set(rows["id"][rows["p"] / 65535 > 0.45]), set(roots[prob > 0.45, 0])
        )


if __name__ == "__main__":
    unittest.main()
