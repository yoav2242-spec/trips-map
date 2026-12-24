#!/bin/sh
# Builds the Android app. Needs: aapt zipalign apksigner dalvik-exchange android-sdk-platform-23 and a JDK.
# Usage: ./build.sh KEYSTORE PASSWORD_FILE OUT.apk   (keep the keystore: updates must be signed with the same key)
set -e
cd "$(dirname "$0")"
J=/usr/lib/android-sdk/platforms/android-23/android.jar
T=$(mktemp -d)
mkdir "$T/c"
javac -nowarn -source 8 -target 8 -bootclasspath $J -d "$T/c" src/io/github/yoav2242spec/tripsmap/*.java
dalvik-exchange --dex --min-sdk-version=26 --output="$T/classes.dex" "$T/c"
aapt package -f -M AndroidManifest.xml -S res -I $J --min-sdk-version 26 --target-sdk-version 34 --version-code ${VERSION:-1} --version-name 1.${VERSION:-1} -F "$T/u.apk"
(cd "$T" && aapt add u.apk classes.dex >/dev/null)
zipalign -f 4 "$T/u.apk" "$T/a.apk"
apksigner sign --ks "$1" --ks-pass "file:$2" --out "$3" "$T/a.apk"
