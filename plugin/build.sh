#!/bin/bash
# Builds out/code-map-plugin.zip with the Java and Kotlin that come with Android Studio. Nothing is downloaded.
# Usage: ./build.sh ["/Applications/Android Studio.app/Contents"]    On Linux: ./build.sh ~/android-studio
set -e
AS="${1:-/Applications/Android Studio.app/Contents}"
cd "$(dirname "$0")"
[ -d "$AS/plugins/android" ] || { echo "Android Studio was not found at: $AS"; exit 1; }
if [ -z "$JAVA_HOME" ]; then if [ -d "$AS/jbr/Contents/Home" ]; then JAVA_HOME="$AS/jbr/Contents/Home"; else JAVA_HOME="$AS/jbr"; fi; fi
K="$AS/plugins/Kotlin/kotlinc/lib"
CP="$(ls "$AS"/lib/*.jar "$AS"/plugins/{android,design-tools}/lib/*.jar | tr '\n' ':')$AS/plugins/Kotlin/lib/kotlin-plugin.jar"

rm -rf out/classes out/stubs out/zip
mkdir -p out/stubs out/classes out/zip/code-map/lib
"$JAVA_HOME/bin/javac" -proc:none -cp "$CP" -d out/stubs $(find stubs -name '*.java')
"$JAVA_HOME/bin/java" -cp "$K/kotlin-compiler.jar:$K/kotlin-stdlib.jar:$K/kotlin-script-runtime.jar:$K/kotlin-reflect.jar:$K/kotlinx-coroutines-core-jvm.jar:$K/kotlin-daemon-client.jar:$K/annotations-13.0.jar" \
  org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -jvm-target 25 -jvm-default no-compatibility -module-name code-map \
  -Xskip-metadata-version-check -cp "$CP:out/stubs" -d out/classes $(find src -name '*.kt')
cp -R res/. out/classes/
cp ../LICENSE ../THIRD-PARTY-NOTICES.md out/classes/META-INF/
"$JAVA_HOME/bin/jar" --create --file out/zip/code-map/lib/code-map.jar -C out/classes .
(cd out/zip && "$JAVA_HOME/bin/jar" --create --no-manifest --file ../code-map-plugin.zip code-map)
echo "Built plugin/out/code-map-plugin.zip"
