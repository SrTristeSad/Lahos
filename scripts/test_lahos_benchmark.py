import tempfile
import unittest
from pathlib import Path
from lahos_benchmark import limits,percentile,summarize,usage,write_report

class BenchmarkTests(unittest.TestCase):
    def test_limits(self):
        limits(8,1);limits(2048,32)
        for requests,workers in [(0,1),(2049,1),(8,0),(8,9),(64,33)]:
            with self.assertRaises(ValueError):limits(requests,workers)
    def test_success_latency_and_failures_separate(self):
        rows=[("feed",200,10),("feed",200,20),("feed",429,1),("groups","transport",100)]
        report=summarize(rows,2)
        self.assertEqual(report["successful"],2)
        self.assertEqual(report["statuses"],{"200":2,"429":1,"transport":1})
        self.assertEqual(report["p95Ms"],20)
        self.assertEqual(report["requestsPerSecond"],2)
        self.assertEqual(report["successfulPerSecond"],1)
        self.assertIsNone(report["routes"]["groups"]["p50Ms"])
        self.assertIsNone(percentile([],.95))
    def test_process_identity_and_rss(self):
        samples=[(1,{"service":{(2,10):(10,100)},"missing":{}}),
                 (2,{"service":{(2,10):(20,150),(3,11):(100,50)},"missing":{}})]
        result=usage(samples)
        self.assertEqual(result["service"]["peakRssBytes"],200)
        self.assertGreater(result["service"]["averageCpuPercent"],0)
        self.assertIsNone(result["missing"]["peakRssBytes"])
    def test_report_is_exclusive(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"report.json"
            self.assertIn('"format": 1',write_report({"format":1},p))
            with self.assertRaises(FileExistsError):write_report({"format":2},p)

if __name__=="__main__":unittest.main()
