"""Idempotent patch for the stock generated Android FlutterActivity."""
from pathlib import Path

STOCK="class MainActivity : FlutterActivity()"
SECURE="""class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        // Protect the window before Flutter can draw credentials or private content.
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        super.onCreate(savedInstanceState)
    }
}"""

def secure_activity(path: Path):
    source=path.read_text(encoding="utf-8")
    if SECURE in source:
        return
    # Do not silently overwrite custom native code or assume an unknown host
    # is protected. Fail the bootstrap and require explicit review.
    if source.count(STOCK)!=1 or not source.rstrip().endswith(STOCK):
        raise RuntimeError("Unexpected MainActivity; review FLAG_SECURE integration manually.")
    path.write_text(source.replace(STOCK,SECURE),encoding="utf-8")
