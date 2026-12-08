import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, Mock
import lahos_setup as setup_tools
import json
import lahos_backup as b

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
        self.assertEqual(env["identity"]["ACCOUNT_MAIL_ENABLED"],"false")
        self.assertEqual(env["mail"]["MAIL_DELIVERY_ENABLED"],"false")
        self.assertEqual(env["mail"]["MAIL_SERVICE_KEY"],"")
        self.assertEqual(env["mail"]["MAIL_RELAY_TOKEN"],"")
        self.assertEqual(ctl.PORTS["mail"],4110)
        self.assertEqual(ctl.PORTS["admin"],4109)
        self.assertNotIn("mail",ctl.DATABASES)
        self.assertIn("mail",ctl.START_ORDER)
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

class BackupTests(unittest.TestCase):
    def test_integrity_and_release(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            for name in ("config","databases","media"):(root/name).mkdir()
            (root/"config/identity.env").write_text("SYNTHETIC=1")
            (root/"databases/identity.dump").write_bytes(b"synthetic dump")
            (root/"media/test.jpg").write_bytes(b"synthetic media")
            manifest={"format":1,"release":"a"*40,"createdAt":"20261206T000000Z","postgresMajor":16,"files":b.inventory(root)}
            (root/"manifest.json").write_text(json.dumps(manifest))
            self.assertEqual(b.verify(root,["identity"],["identity"],"a"*40),manifest)
            with self.assertRaises(b.BackupError):b.verify(root,["identity"],["identity"],"b"*40)
            (root/"media/test.jpg").write_bytes(b"tampered")
            with self.assertRaises(b.BackupError):b.verify(root,["identity"],["identity"])
    def test_links_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            (root/"link").symlink_to("/etc/passwd")
            with self.assertRaises(b.BackupError):b.inventory(root)
    def test_copy_media(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);source=root/"source";source.mkdir()
            (source/"one").write_bytes(b"synthetic")
            b.copy_media(source,root/"copy")
            self.assertEqual(b.inventory(source),b.inventory(root/"copy"))
    def test_restore_command_is_non_destructive(self):
        args=b.restore_args("identity",Path("/tmp/synthetic.dump"))
        self.assertIn("--single-transaction",args)
        self.assertIn("--exit-on-error",args)
        self.assertNotIn("--clean",args)
        self.assertNotIn("--create",args)

class ReleaseTests(unittest.TestCase):
    def test_history(self):
        old=["001_initial.sql abc"]
        new=old+["002_change.sql def"]
        self.assertTrue(ctl.compatible_history(old,new,True))
        self.assertFalse(ctl.compatible_history(new,old,True))
        self.assertFalse(ctl.compatible_history(old,new))
        self.assertTrue(ctl.compatible_history(old,old))
        self.assertFalse(ctl.compatible_history(["001_initial.sql altered"],new,True))
    def test_manifest(self):
        for service in ctl.DATABASES:
            rows=ctl.migration_manifest(path.resolve().parents[1],service)
            self.assertTrue(rows)
            for row in rows:self.assertRegex(row.split()[1],r"^[a-f0-9]{64}$")

class SetupTests(unittest.TestCase):
    def test_commit_and_credentials(self):
        self.assertTrue(setup_tools.valid_commit("a"*40))
        self.assertFalse(setup_tools.valid_commit("main"))
        self.assertEqual(setup_tools.owner_credentials(" Owner ","x"*16,"x"*16),("owner","x"*16))
        for user,pw,confirm in [("x","x"*16,"x"*16),("owner","short","short"),("owner","x"*16,"y"*16),("owner","x"*16+"\n","x"*16+"\n")]:
            with self.assertRaises(ValueError):setup_tools.owner_credentials(user,pw,confirm)
    def test_warnings_do_not_block(self):
        self.assertEqual(setup_tools.failed([{"check":"ram","blocking":False,"ok":False},
            {"check":"node","blocking":True,"ok":False}]),["node"])
    def test_existing_installation_refused_before_mutation(self):
        with tempfile.TemporaryDirectory() as d:
            with patch.object(ctl,"ROOT",Path(d)),patch.object(ctl,"run",return_value=Mock(stdout="a"*40)),patch.object(ctl,"install") as install:
                with self.assertRaises(ctl.Failure):ctl.fresh_setup(Path(d),"a"*40)
                install.assert_not_called()
    def test_setup_stops_at_existing_database(self):
        from contextlib import ExitStack
        with tempfile.TemporaryDirectory() as d, ExitStack() as stack:
            base=Path(d)
            for key in ("ROOT","CONFIG","MEDIA","RELEASES","UNITS"):
                stack.enter_context(patch.object(ctl,key,base/key))
            stack.enter_context(patch.object(ctl,"run",side_effect=[Mock(stdout="a"*40)]+[Mock(stdout="not-found") for _ in range(len(ctl.START_ORDER)+2)]))
            stack.enter_context(patch.object(ctl,"host_check",return_value=0))
            stack.enter_context(patch.object(ctl,"pg_admin",side_effect=["16","1"]))
            install=stack.enter_context(patch.object(ctl,"install"))
            with self.assertRaises(ctl.Failure):ctl.fresh_setup(base,"a"*40)
            install.assert_not_called()
    def test_wrong_commit_refused(self):
        with patch.object(ctl,"run",return_value=Mock(stdout="a"*40)),patch.object(ctl,"install") as install:
            with self.assertRaises(ctl.Failure):ctl.fresh_setup(Path("/tmp"),"b"*40)
            install.assert_not_called()

class MailUpgradeTests(unittest.TestCase):
    def test_exact_additions_and_preserved_credentials(self):
        root=path.resolve().parents[1]
        current=ctl.make_config(root)
        legacy={s:dict(current[s]) for s in ctl.LEGACY_SERVICES}
        for k in ctl.MAIL_IDENTITY_ADDITIONS:legacy["identity"].pop(k)
        result=ctl.mail_upgrade_config(legacy,root)
        for service,env in legacy.items():
            for k,v in env.items():self.assertEqual(result[service][k],v)
        self.assertEqual(result["mail"]["MAIL_DELIVERY_ENABLED"],"false")
        self.assertEqual(result["identity"]["ACCOUNT_MAIL_ENABLED"],"false")
        self.assertNotIn("ACCOUNT_MAIL_ENABLED",legacy["identity"])
        legacy["identity"]["ACCOUNT_MAIL_ENABLED"]="true"
        with self.assertRaises(ctl.Failure):ctl.mail_upgrade_config(legacy,root)
        legacy["identity"].pop("ACCOUNT_MAIL_ENABLED")
        legacy["gateway"]["IDENTITY_URL"]="http://127.0.0.1:9999"
        with self.assertRaises(ctl.Failure):ctl.mail_upgrade_config(legacy,root)
    def test_verify_legacy_backup_uses_exact_old_topology(self):
        with patch.object(ctl,"private_backup",return_value=Path("/tmp/fixture")),patch.object(ctl.backup_tools,"verify",return_value={"release":"a"*40,"postgresMajor":16}) as verify,patch.object(ctl.backup_tools,"check_client_versions"),patch.object(ctl,"run"):
            ctl.verify_backup("fixture",True)
            verify.assert_called_once_with(Path("/tmp/fixture"),ctl.LEGACY_SERVICES,ctl.DATABASES)
    def test_private_config_append_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as d, patch.object(ctl,"CONFIG",Path(d)):
            original=b"KEY=value\n"
            p=Path(d)/"identity.env";p.write_bytes(original)
            ctl.write_upgrade_env("identity",{"NEW":"false"},original)
            self.assertEqual(p.read_bytes(),original+b"NEW=false\n")
            self.assertEqual(p.stat().st_mode&0o777,0o600)
            with self.assertRaises(ctl.Failure):ctl.write_upgrade_env("identity",{"NEW":"false"},original)
            ctl.write_upgrade_env("mail",{"PORT":"4110"})
            with self.assertRaises(ctl.Failure):ctl.write_upgrade_env("mail",{"PORT":"4111"})
            self.assertEqual((Path(d)/"mail.env").read_text(),"PORT=4110\n")

if __name__=="__main__":unittest.main()
