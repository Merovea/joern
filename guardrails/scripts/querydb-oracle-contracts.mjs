export const REQUIRED_QUERYDB_SCANNERS = ["android/ArbitraryFileWrites","android/ExternalStorage","android/Intents","android/JavaScriptInterface","android/Misconfigurations","android/RootDetection","android/UnprotectedAppParts","android/UnsafeReflection","c/CopyLoops","c/CredentialDrop","c/DangerousFunctions","c/FileOpRace","c/HeapBasedOverflow","c/IntegerTruncations","c/Metrics","c/MissingLengthCheck","c/NullTermination","c/RetvalChecks","c/SignedLeftShift","c/SocketApi","c/UseAfterFree","ghidra/DangerousFunctions","ghidra/UserInputIntoDangerousFunctions","java/CertificateChecks","java/CrossSiteScripting","java/CryptographyMisuse","java/DangerousFunctions","java/SQLInjection","java/SpringExpressionLanguageInjection","kotlin/NetworkCommunication","kotlin/NetworkProtocols","kotlin/PathTraversals","php/MagicHash","php/PhpJoern","php/SQLInjection","php/ShellExec","php/TwigTemplateInjection"];

export const REQUIRED_QUERYDB_QUERIES = {
  "android/ArbitraryFileWrites": [
    "broadcast-to-file-write"
  ],
  "android/ExternalStorage": [
    "external-storage-to-dex-classloader"
  ],
  "android/Intents": [
    "intent-to-runtime-exec"
  ],
  "android/JavaScriptInterface": [
    "insecure-load-url-to-exec"
  ],
  "android/Misconfigurations": [
    "manifest-backup-enabled",
    "tap-jacking",
    "vuln-prng-android-v16_18"
  ],
  "android/RootDetection": [
    "root-detection-via-file-checks"
  ],
  "android/UnprotectedAppParts": [
    "intent-redirection"
  ],
  "android/UnsafeReflection": [
    "fragment-injection"
  ],
  "c/CopyLoops": [
    "copy-loop"
  ],
  "c/CredentialDrop": [
    "setgid-without-setgroups",
    "setuid-without-setgid"
  ],
  "c/DangerousFunctions": [
    "call-to-gets",
    "call-to-getwd",
    "call-to-scanf",
    "call-to-strcat",
    "call-to-strcpy",
    "call-to-strtok",
    "format-controlled-printf"
  ],
  "c/FileOpRace": [
    "file-operation-race"
  ],
  "c/HeapBasedOverflow": [
    "malloc-memcpy-int-overflow"
  ],
  "c/IntegerTruncations": [
    "strlen-truncation"
  ],
  "c/Metrics": [
    "multiple-returns",
    "too-high-complexity",
    "too-long",
    "too-many-loops",
    "too-many-params",
    "too-nested"
  ],
  "c/MissingLengthCheck": [
    "constant-array-access-no-check"
  ],
  "c/NullTermination": [
    "strncpy-no-null-term"
  ],
  "c/RetvalChecks": [
    "unchecked-read-recv-malloc"
  ],
  "c/SignedLeftShift": [
    "signed-left-shift"
  ],
  "c/SocketApi": [
    "socket-send"
  ],
  "c/UseAfterFree": [
    "free-field-no-reassign",
    "free-follows-value-reuse",
    "free-returned-value"
  ],
  "ghidra/DangerousFunctions": [
    "call-to-strcpy-ghidra"
  ],
  "ghidra/UserInputIntoDangerousFunctions": [
    "getenv-to-strcpy"
  ],
  "java/CertificateChecks": [
    "ineffective-certificate-check"
  ],
  "java/CrossSiteScripting": [
    "xss-servlet"
  ],
  "java/CryptographyMisuse": [
    "low-pbe-key-iterations",
    "unsafe-crypto-hash-algo"
  ],
  "java/DangerousFunctions": [
    "call-to-exec"
  ],
  "java/SQLInjection": [
    "sql-injection"
  ],
  "java/SpringExpressionLanguageInjection": [
    "Spring-Expression-Language-Injection"
  ],
  "kotlin/NetworkCommunication": [
    "usage-of-nop-trust-manager"
  ],
  "kotlin/NetworkProtocols": [
    "usage-of-insecure-protocol"
  ],
  "kotlin/PathTraversals": [
    "unzip-directory-traversal"
  ],
  "php/MagicHash": [
    "magic-hash"
  ],
  "php/PhpJoern": [
    "phpjoern_cmdi",
    "phpjoern_codei",
    "phpjoern_sqli",
    "phpjoern_uuf",
    "phpjoern_xss"
  ],
  "php/SQLInjection": [
    "php-sql-injection"
  ],
  "php/ShellExec": [
    "shell-exec"
  ],
  "php/TwigTemplateInjection": [
    "twig-template-injection"
  ]
};

export const REQUIRED_QUERYDB_FIXTURE_PATHS = [
  "fixtures/android/ArbitraryFileWrites/AndroidManifest.xml",
  "fixtures/android/ArbitraryFileWrites/MainActivity.java",
  "fixtures/android/ArbitraryFileWrites/WriteFileBroadcastReceiver.java",
  "fixtures/android/ExternalStorage/AndroidManifest.xml",
  "fixtures/android/ExternalStorage/DexClassLoaderActivity.java",
  "fixtures/android/Intents/AndroidManifest.xml",
  "fixtures/android/Intents/DeepLinkActivity.java",
  "fixtures/android/JavaScriptInterface/AndroidManifest.xml",
  "fixtures/android/JavaScriptInterface/JavaScriptBridge.java",
  "fixtures/android/JavaScriptInterface/MainActivity.java",
  "fixtures/android/Misconfigurations/AndroidManifest.xml",
  "fixtures/android/Misconfigurations/SomeActivity.kt",
  "fixtures/android/Misconfigurations/build.gradle",
  "fixtures/android/RootDetection/RootDetectionActivity.kt",
  "fixtures/android/UnprotectedAppParts/UnprotectedAppParts.kt",
  "fixtures/android/UnsafeReflection/SomeActivity.kt",
  "fixtures/android/UnsafeReflection/build.gradle",
  "fixtures/c/CopyLoops/Fixture.c",
  "fixtures/c/CredentialDrop/Fixture.c",
  "fixtures/c/DangerousFunctions/Fixture.c",
  "fixtures/c/FileOpRace/Fixture.c",
  "fixtures/c/HeapBasedOverflow/Fixture.c",
  "fixtures/c/IntegerTruncations/Fixture.c",
  "fixtures/c/Metrics/Fixture.c",
  "fixtures/c/MissingLengthCheck/Fixture.c",
  "fixtures/c/NullTermination/Fixture.c",
  "fixtures/c/RetvalChecks/Fixture.c",
  "fixtures/c/SignedLeftShift/Fixture.c",
  "fixtures/c/SocketApi/Fixture.c",
  "fixtures/c/UseAfterFree/Fixture.c",
  "fixtures/ghidra/DangerousFunctions/Fixture.c",
  "fixtures/ghidra/UserInputIntoDangerousFunctions/Fixture.c",
  "fixtures/java/CertificateChecks/Fixture.java",
  "fixtures/java/CrossSiteScripting/HttpServletRequest.java",
  "fixtures/java/CrossSiteScripting/HttpServletResponse.java",
  "fixtures/java/CrossSiteScripting/Servlet.java",
  "fixtures/java/CryptographyMisuse/Fixture.java",
  "fixtures/java/DangerousFunctions/Fixture.java",
  "fixtures/java/SQLInjection/Controller.java",
  "fixtures/java/SQLInjection/ModelAndView.java",
  "fixtures/java/SpringExpressionLanguageInjection/Fixture.java",
  "fixtures/kotlin/NetworkCommunication/Fixture.kt",
  "fixtures/kotlin/NetworkProtocols/Fixture.kt",
  "fixtures/kotlin/PathTraversals/Fixture.kt",
  "fixtures/php/MagicHash/Fixture.php",
  "fixtures/php/PhpJoern/Fixture.php",
  "fixtures/php/SQLInjection/Fixture.php",
  "fixtures/php/ShellExec/Fixture.php",
  "fixtures/php/TwigTemplateInjection/Fixture.php",
  "fixtures/traversal/Fixture.c"
];

export const REQUIRED_QUERYDB_EXPECTED_PATHS = [
  "expected/android/ArbitraryFileWrites.json",
  "expected/android/ExternalStorage.json",
  "expected/android/Intents.json",
  "expected/android/JavaScriptInterface.json",
  "expected/android/Misconfigurations.json",
  "expected/android/RootDetection.json",
  "expected/android/UnprotectedAppParts.json",
  "expected/android/UnsafeReflection.json",
  "expected/c/CopyLoops.json",
  "expected/c/CredentialDrop.json",
  "expected/c/DangerousFunctions.json",
  "expected/c/FileOpRace.json",
  "expected/c/HeapBasedOverflow.json",
  "expected/c/IntegerTruncations.json",
  "expected/c/Metrics.json",
  "expected/c/MissingLengthCheck.json",
  "expected/c/NullTermination.json",
  "expected/c/RetvalChecks.json",
  "expected/c/SignedLeftShift.json",
  "expected/c/SocketApi.json",
  "expected/c/UseAfterFree.json",
  "expected/ghidra/DangerousFunctions.json",
  "expected/ghidra/UserInputIntoDangerousFunctions.json",
  "expected/java/CertificateChecks.json",
  "expected/java/CrossSiteScripting.json",
  "expected/java/CryptographyMisuse.json",
  "expected/java/DangerousFunctions.json",
  "expected/java/SQLInjection.json",
  "expected/java/SpringExpressionLanguageInjection.json",
  "expected/kotlin/NetworkCommunication.json",
  "expected/kotlin/NetworkProtocols.json",
  "expected/kotlin/PathTraversals.json",
  "expected/php/MagicHash.json",
  "expected/php/PhpJoern.json",
  "expected/php/SQLInjection.json",
  "expected/php/ShellExec.json",
  "expected/php/TwigTemplateInjection.json"
];

export const REQUIRED_TRAVERSAL_OPERATIONS = ["call_argument_codes","call_argument_non_literal_calls","cfg_next_codes","method_internal_parameter_threshold","method_regex_call_codes","method_regex_enclosing_method_names","method_return_eval_type","reachable_by_call_codes"];

export const ALLOWED_EMPTY_QUERY_NAMES = ["too-long","vuln-prng-android-v16_18"];
