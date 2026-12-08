"""Generate Android host once; preserve authored Flutter source."""
from pathlib import Path
import subprocess
import xml.etree.ElementTree as ET
from secure_android import secure_activity
root=Path(__file__).resolve().parents[1]
if not (root/"android").exists():
    subprocess.run(["flutter","create","--platforms=android","--project-name","lahos_app","--org","com.lahos","--no-pub","."],cwd=root,check=True)
ns="http://schemas.android.com/apk/res/android"
ET.register_namespace("android",ns)
def edit(path,debug):
    tree=ET.parse(path);manifest=tree.getroot()
    if not any(x.get("{"+ns+"}name")=="android.permission.INTERNET" for x in manifest.findall("uses-permission")):
        manifest.insert(0,ET.Element("uses-permission",{"{"+ns+"}name":"android.permission.INTERNET"}))
    app=manifest.find("application")
    if app is None:app=ET.SubElement(manifest,"application")
    app.set("{"+ns+"}usesCleartextTraffic","true" if debug else "false")
    if not debug:
        app.set("{"+ns+"}allowBackup","false")
        app.set("{"+ns+"}label","Lahos")
    if debug:
        tools="http://schemas.android.com/tools"
        ET.register_namespace("tools",tools)
        app.set("{"+tools+"}replace","android:usesCleartextTraffic,android:label")
        app.set("{"+ns+"}label","Lahos Dev")
    tree.write(path,encoding="utf-8",xml_declaration=True)
edit(root/"android/app/src/main/AndroidManifest.xml",False)
edit(root/"android/app/src/debug/AndroidManifest.xml",True)
secure_activity(root/"android/app/src/main/kotlin/com/lahos/lahos_app/MainActivity.kt")
print("Android host ready. HTTP requires explicit debug flag; FLAG_SECURE enabled.")
