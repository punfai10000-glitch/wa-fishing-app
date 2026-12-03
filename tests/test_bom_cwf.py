"""BOM Coastal Waters Forecast wind parsing (pipeline/fetch_bom_cwf.py). Run: python3 -m unittest discover -s tests -p 'test_*.py'"""
import os, sys, unittest
from datetime import datetime, timezone, timedelta
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'pipeline'))
import fetch_bom_cwf as c

PERTH = timezone(timedelta(hours=8))
DAY = datetime(2026, 12, 3, 0, 0, tzinfo=PERTH)


def floor_by_hour(text):
    rows = c.floors(c.parse(text), DAY, DAY + timedelta(days=1))
    return {datetime.fromtimestamp(t, PERTH).hour: lo for t, lo, _ in rows}


class BomWind(unittest.TestCase):
    def test_afternoon_increase_only_from_1pm(self):
        f = floor_by_hour('Southerly 10 to 15 knots increasing to 20 to 25 knots in the afternoon.')
        self.assertEqual(f[9], round(10 * 1.852))
        self.assertEqual(f[12], round(10 * 1.852))
        self.assertEqual(f[13], round(20 * 1.852))

    def test_unknown_time_word_never_raises_the_morning(self):
        c.UNPARSED.clear()
        f = floor_by_hour('Southerly 10 to 15 knots increasing to 20 to 25 knots at times.')
        self.assertEqual(f[7], round(10 * 1.852), 'morning stays at the lower speed')
        self.assertEqual(f[15], round(10 * 1.852), 'and so does the afternoon: we do not know when it happens')
        self.assertEqual(c.UNPARSED, ['increasing to 20 to 25 knots at times'])

    def test_unknown_time_word_on_a_decrease_uses_the_lower_speed_all_day(self):
        f = floor_by_hour('Southwesterly 20 to 25 knots easing to 10 to 15 knots.')
        self.assertEqual(f[3], round(10 * 1.852))

    def test_about_and_variable_set_no_floor(self):
        f = floor_by_hour('Variable about 10 knots becoming southwesterly 15 to 20 knots in the early afternoon.')
        self.assertIsNone(f[9])
        self.assertEqual(f[12], round(15 * 1.852))

    def test_reaching_up_to_peaks_are_ignored(self):
        f = floor_by_hour('Southerly 15 to 20 knots, reaching up to 30 knots offshore during the afternoon.')
        self.assertEqual(f[15], round(15 * 1.852))


if __name__ == '__main__':
    unittest.main()
