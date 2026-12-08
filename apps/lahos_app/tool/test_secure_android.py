import tempfile
import unittest
from pathlib import Path
from secure_android import secure_activity

class SecureAndroidTests(unittest.TestCase):
    def test_stock_activity_is_patched_and_idempotent(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"MainActivity.kt"
            p.write_text("package com.lahos.lahos_app\n\nimport io.flutter.embedding.android.FlutterActivity\n\nclass MainActivity : FlutterActivity()\n")
            secure_activity(p)
            first=p.read_text()
            self.assertIn("FLAG_SECURE",first)
            self.assertLess(first.index("window.addFlags"),first.index("super.onCreate"))
            secure_activity(p)
            self.assertEqual(p.read_text(),first)
    def test_custom_activity_not_overwritten(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"MainActivity.kt"
            original="class MainActivity : FlutterActivity() { fun existing() {} }\n"
            p.write_text(original)
            with self.assertRaises(RuntimeError):secure_activity(p)
            self.assertEqual(p.read_text(),original)

if __name__=="__main__":unittest.main()
