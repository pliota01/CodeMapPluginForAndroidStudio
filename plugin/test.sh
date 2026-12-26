#!/bin/bash
# Builds the plugin and checks its local server without starting Android Studio. Needs Python 3.
# Usage: ./test.sh ["/Applications/Android Studio.app/Contents"]
set -e
AS="${1:-/Applications/Android Studio.app/Contents}"
cd "$(dirname "$0")"
./build.sh "$AS"
if [ -z "$JAVA_HOME" ]; then if [ -d "$AS/jbr/Contents/Home" ]; then JAVA_HOME="$AS/jbr/Contents/Home"; else JAVA_HOME="$AS/jbr"; fi; fi
K="$AS/plugins/Kotlin/kotlinc/lib"
rm -rf out/test && mkdir -p out/test
"$JAVA_HOME/bin/java" -cp "$K/kotlin-compiler.jar:$K/kotlin-stdlib.jar:$K/kotlin-script-runtime.jar:$K/kotlin-reflect.jar:$K/kotlinx-coroutines-core-jvm.jar:$K/annotations-13.0.jar" \
  org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -jvm-target 25 -cp "out/classes:$K/kotlin-stdlib.jar" -d out/test test/TestHost.kt
export JAVA="$JAVA_HOME/bin/java" TEST_CLASSPATH="out/classes:out/test:$(ls "$AS"/lib/*gson*.jar | tr '\n' ':')$K/kotlin-stdlib.jar"
python3 test/server_test.py
