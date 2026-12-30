"""Still-pose tests. No GPU or model weights needed for the motion checks."""
import unittest
import numpy as np

from garment import check_stable, settle_still


class RestTest(unittest.TestCase):
    def solve(self, shift):
        x = np.zeros((100, 3), np.float32)
        pins = np.zeros(100, bool)
        pins[:50] = True
        def step(prev, body, nxt, targets):
            result = prev.copy()
            result[~pins, 1] -= shift()
            return result
        return settle_still(x, pins, x, x[pins], step, lambda progress: None)

    def test_waits_for_quiet_intervals(self):
        count = 0
        def fall():
            nonlocal count
            count += 1
            return .0005 if count <= 150 else 0.
        result, steps, motion = self.solve(fall)
        self.assertGreaterEqual(steps, 210)
        np.testing.assert_allclose(result[50:, 1], -.075, atol=1e-6)
        self.assertEqual(motion, 0.)

    def test_bounded_when_moving(self):
        _, steps, motion = self.solve(lambda: .0004)
        self.assertLessEqual(steps, 600)
        self.assertGreater(motion, 10.)

    def test_unstable_result_names_step_and_displacement(self):
        start = np.zeros((4, 3), np.float32)
        check_stable(start, start, 1)
        moved = start.copy()
        moved[0, 1] = 25
        with self.assertRaisesRegex(ValueError, 'at step 222, largest displacement 25000 mm$'):
            check_stable(moved, start, 222)
        moved[1] = np.nan
        with self.assertRaisesRegex(ValueError, '25000 mm, 1 of 4 vertices lost$'):
            check_stable(moved, start, 222)
        moved[0, 1] = 1e30
        with self.assertRaisesRegex(ValueError, 'over 1 km') as caught:
            check_stable(moved, start, 222)
        self.assertLess(len(str(caught.exception)), 160)
        with self.assertRaisesRegex(ValueError, 'no valid positions'):
            check_stable(np.full((4, 3), np.nan, np.float32), start, 3)


if __name__ == '__main__':
    unittest.main()
