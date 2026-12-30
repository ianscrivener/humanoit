"""Synthetic checks for UV registration and geometry-driven beard shadows."""

import unittest

import numpy as np

from shadow import atlas, visibility


class ShadowTest(unittest.TestCase):
    def test_uv_seam_and_excluded_body_vertices(self):
        # The face occupies the left tile. The body has no head anchors.
        chart = {
            "base": [0, 1, 2, 3, 0, 20, 21, 22],
            "uv": [0, 1, 0.5, 1, 0.5, 0, 0, 0, 0, 1, 0.6, 1, 0.9, 1, 0.9, 0],
            "tri": [0, 1, 2, 4, 2, 3, 5, 6, 7],
            "shade": [0.4, 0.4, 0.8, 0.8, 0.4, 0, 0, 0],
        }
        anchor = np.array([[0, 0, 0], [0.01, 0, 0], [0.01, 0.01, 0], [0, 0.01, 0]])
        tile, valid = atlas(chart, anchor, 4)
        self.assertTrue(valid.all())
        np.testing.assert_allclose(tile[0, 0], [1.25, 1.25, 0, 0.45])
        np.testing.assert_allclose(tile[-1, -1], [8.75, 8.75, 0, 0.75])

    def test_area_overlap_and_unlit_reference(self):
        skin = np.array([[0, 0, 0], [0, 0, 20]])
        sample = np.array([[0.0, 0.0, 0.0, 0.6, 0.2]])

        def shade(field, gap=0, confidence=1):
            reference = (skin, np.full(2, gap), np.full(2, confidence))
            return visibility(skin, field, reference)

        one = shade(sample)
        self.assertTrue(0 < one[0] < 1)
        self.assertEqual(one[1], 1)
        np.testing.assert_allclose(shade(np.repeat(sample, 2, axis=0)), one**2)
        np.testing.assert_allclose(shade(sample * [1, 1, 1, 1, 0], 1), 1)
        np.testing.assert_allclose(shade(sample, 1, 0), one)
        self.assertLess(shade(sample, 0.5)[0], one[0])
        self.assertEqual(shade(sample, 0.5)[1], 1)


if __name__ == "__main__":
    unittest.main()
