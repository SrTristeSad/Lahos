import unittest
import lahos_media_review as m

ASSET="00000000-0000-4000-8000-000000000001"
OP="00000000-0000-4000-8000-000000000002"

class ReviewTests(unittest.TestCase):
    def test_review_filters_and_metadata(self):
        sql=m.review_sql("blocked",20)
        self.assertIn("classification='blocked'",sql)
        self.assertIn("LIMIT 20",sql)
        self.assertNotIn("owner_subject",sql)
        self.assertNotIn("owner_profile_id",sql)
        for state,limit in [("bad",20),("all",101),("all",True)]:
            with self.assertRaises(m.ReviewError):m.review_sql(state,limit)
    def test_quarantine_escapes_reason_and_requires_confirmation(self):
        reason="Synthetic review ' quote ;"
        sql=m.quarantine_sql(ASSET,OP,reason,ASSET)
        self.assertIn(reason.encode().hex(),sql)
        self.assertNotIn(reason,sql)
        for asset,operation,rationale,confirm in [(ASSET,OP,reason,OP),("x",OP,reason,ASSET),(ASSET,"x",reason,ASSET),(ASSET,OP,"short",ASSET)]:
            with self.assertRaises(m.ReviewError):m.quarantine_sql(asset,operation,rationale,confirm)
    def test_history_and_parse(self):
        sql=m.history_sql(ASSET)
        self.assertIn("quarantine_events",sql)
        self.assertIn("classification_events",sql)
        self.assertEqual(m.parse_result("[]"),[])
        with self.assertRaises(m.ReviewError):m.parse_result("")
        with self.assertRaises(m.ReviewError):m.parse_result("invalid")
if __name__=="__main__":unittest.main()
