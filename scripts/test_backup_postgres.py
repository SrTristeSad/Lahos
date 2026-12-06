"""Destructive only inside two randomly named disposable CI databases."""
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import unittest
import lahos_backup as backup

@unittest.skipUnless(os.getenv("LAHOS_BACKUP_CI")=="1","Requires disposable CI PostgreSQL")
class PostgresBackupTest(unittest.TestCase):
    def test_custom_dump_restore(self):
        backup.check_client_versions(16)
        env=backup.pg_env(os.environ["PGPASSWORD"])
        user=os.environ["PGUSER"]
        prefix="lahos_backup_test_"+secrets.token_hex(6)
        source=prefix+"_source"
        target=prefix+"_target"
        def sql(db,query):
            result=subprocess.run(["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p","5432","-U",user,"-d",db],input=query,text=True,env=env,capture_output=True,check=True)
            return result.stdout.strip()
        try:
            sql("postgres","CREATE DATABASE "+source+";")
            sql("postgres","CREATE DATABASE "+target+";")
            sql(source,"CREATE TABLE fixture(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, value text NOT NULL); INSERT INTO fixture(value) VALUES ('synthetic account'),('synthetic message');")
            with tempfile.TemporaryDirectory() as d:
                path=Path(d)/"fixture.dump"
                # Keep the actual production flags, replace only the fixed
                # role/database locators with isolated fixture locators.
                def test_args(args,db):
                    args[args.index("-U")+1]=user
                    args[args.index("-d")+1]=db
                    return args
                subprocess.run(test_args(backup.dump_args("identity",path),source),env=env,check=True,capture_output=True)
                subprocess.run(["pg_restore","--list",path],check=True,capture_output=True)
                subprocess.run(test_args(backup.restore_args("identity",path),target),env=env,check=True,capture_output=True)
                self.assertEqual(sql(source,"SELECT id||':'||value FROM fixture ORDER BY id;"),sql(target,"SELECT id||':'||value FROM fixture ORDER BY id;"))
                self.assertEqual(sql(target,"INSERT INTO fixture(value) VALUES ('new') RETURNING id;"),"3")
                # Reapplying to a nonempty target fails, leaving prior data intact.
                result=subprocess.run(test_args(backup.restore_args("identity",path),target),env=env,capture_output=True)
                self.assertNotEqual(result.returncode,0)
                self.assertEqual(sql(target,"SELECT count(*) FROM fixture;"),"3")
        finally:
            for db in (target,source):
                sql("postgres","DROP DATABASE IF EXISTS "+db+";")

if __name__=="__main__":unittest.main()
