import importlib.util
from pathlib import Path
import tempfile
import unittest

path=Path(__file__).with_name("lahosctl.py")
spec=importlib.util.spec_from_file_location("lahosctl",path)
ctl=importlib.util.module_from_spec(spec);spec.loader.exec_module(ctl)

class ConfigTests(unittest.TestCase):
    def test_all_service_credentials(self):
        root=path.resolve().parents[1]
        env=ctl.make_config(root)
        self.assertEqual(set(env),set(ctl.SERVICES))
        distinct=set()
        for link in ctl.LINKS:
            values={env[s][key] for s,key in link}
            self.assertEqual(len(values),1)
            value=values.pop()
            self.assertRegex(value,r"^[a-f0-9]{64}$")
            self.assertNotIn(value,distinct);distinct.add(value)
        for s in ctl.DATABASES:
            password=ctl.db_password(s,env[s])
            self.assertNotIn(password,distinct);distinct.add(password)
        for e in env.values():
            self.assertEqual(e["NODE_ENV"],"production")
            self.assertEqual(e["HOST"],"127.0.0.1")
            self.assertTrue(all(v=="false" for k,v in e.items() if k.startswith("ALLOW_")))
        self.assertEqual(env["identity"]["AGE_VERIFIER_KEY"],"")
        self.assertEqual(env["identity"]["RESTRICTED_MODE_DEV_KEY"],"")
        self.assertEqual(env["media"]["CLASSIFICATION_DEV_KEY"],"")
    def test_migration_wrappers(self):
        root=path.resolve().parents[1]
        for s in ctl.DATABASES:
            for file in (root/"services"/s/"migrations").glob("*.sql"):
                self.assertTrue(ctl.MIGRATION.fullmatch(file.name))
                self.assertTrue(ctl.migration_body(file.read_text()).strip())
        with self.assertRaises(ctl.Failure):ctl.migration_body("DROP TABLE accounts;")
    def test_env_rejects_shell_syntax(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"env"
            p.write_text("KEY=value\nKEY=duplicate\n")
            with self.assertRaises(ctl.Failure):ctl.read_env(p)
            p.write_text("KEY=some value\n")
            with self.assertRaises(ctl.Failure):ctl.read_env(p)

if __name__=="__main__":unittest.main()
