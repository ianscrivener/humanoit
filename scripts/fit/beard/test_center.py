"""Synthetic tests. Run with python -B scripts/fit/beard/test_center.py."""

import unittest

import numpy as np
from center import center_fill


class CenterTest(unittest.TestCase):
    def test_fill_requires_mask_darkness_and_flow(self):
        marks = np.zeros((468, 2))
        marks[[2, 0, 61, 291]] = [[70, 40], [70, 65], [20, 65], [120, 65]]
        maps = {
            key: np.ones((70, 100))
            for key in ["flow_valid", "mask", "coherence_score", "relative_darkness"]
        }
        maps["origin_xy"] = np.array([20, 20])
        self.assertEqual(center_fill(maps, marks), 100)
        for key in ["flow_valid", "mask", "coherence_score", "relative_darkness"]:
            blank = np.ones((70, 100))
            blank[20:35, 42:59] = 0
            self.assertEqual(center_fill({**maps, key: blank}, marks), 0)
        marks[0] = marks[2]
        with self.assertRaises(ValueError):
            center_fill(maps, marks)


if __name__ == "__main__":
    unittest.main()
