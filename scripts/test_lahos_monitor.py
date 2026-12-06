import unittest
from unittest.mock import patch
import subprocess
from pathlib import Path
import lahos_monitor as m

class MonitorTests(unittest.TestCase):
    def test_cpu_delta_excludes_guest_double_count(self):
        a=m.cpu_ticks("cpu 100 0 30 800 10 2 3 0 5 0\n")
        b=m.cpu_ticks("cpu 120 0 40 865 15 2 3 0 10 0\n")
        self.assertEqual(m.cpu_percent(a,b),30.0)
        self.assertIsNone(m.cpu_percent(a,a))
        self.assertIsNone(m.cpu_percent(b,a))
    def test_mem_available(self):
        value=m.memory_stats("MemTotal: 1000 kB\nMemAvailable: 250 kB\nSwapTotal: 100 kB\nSwapFree: 70 kB\n")
        self.assertEqual(value["totalBytes"],1024000)
        self.assertEqual(value["usedPercent"],75.0)
    def test_query_failure_is_unknown(self):
        with patch.object(m,"pg_json",side_effect=subprocess.TimeoutExpired("psql",7)):
            self.assertIsNone(m.queue_metrics("media","test-only"))
            self.assertIsNone(m.database_metrics(["media"]))
    def test_systemd_missing(self):
        with patch.object(m,"command",side_effect=OSError()):
            self.assertEqual(m.unit_stats("identity")["activeState"],"unknown")
    def test_alerts(self):
        snapshot={"host":{"cpuPercent":93,"memory":{"usedPercent":95},"disks":{"system":{"usedPercent":97}}},
          "services":{"identity":{"activeState":"active","api":{"ok":False}},"media-worker":{"activeState":"failed","api":None}},
          "postgres":{"maxConnections":100,"totalConnections":90,"databases":{"lahos_identity":{}}},
          "expectedDatabases":["lahos_identity","lahos_media"],
          "queues":{"media":{"oldestQueuedSeconds":610,"oldestProcessingSeconds":301},"messenger":{"oldestSeconds":601},"trust":None},
          "maintenance":True}
        codes={a["code"] for a in m.evaluate(snapshot)}
        self.assertEqual(codes,{"cpu_high_sample","memory_high","disk_critical","api_unavailable","unit_not_active","connections_high","database_missing","media_queue_old","media_processing_old","notification_queue_old","queue_metrics_unavailable","maintenance_marker"})
    def test_healthy(self):
        snapshot={"host":{"cpuPercent":1,"memory":{"usedPercent":20},"disks":{"system":{"usedPercent":40}}},
          "services":{"identity":{"activeState":"active","api":{"ok":True}}},
          "postgres":{"maxConnections":100,"totalConnections":1,"databases":{"lahos_identity":{}}},
          "expectedDatabases":["lahos_identity"],"queues":{},"maintenance":False}
        self.assertEqual(m.evaluate(snapshot),[])

    def test_backup_inventory(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            for name in ("lahos-20261206T010000Z-abcdef12","lahos-20261206T020000Z-abcdef13"):
                p=root/name;p.mkdir();(p/"manifest.json").write_text("not inspected")
            (root/"lahos-20261206T030000Z-abcdef14").symlink_to(root/"lahos-20261206T020000Z-abcdef13")
            result=m.backup_inventory(root,1)
            self.assertTrue(result["truncated"])
            self.assertEqual(result["items"][0]["name"],"lahos-20261206T020000Z-abcdef13")
            self.assertEqual(result["items"][0]["createdAt"],"2026-12-06T02:00:00+00:00")

if __name__=="__main__":unittest.main()
