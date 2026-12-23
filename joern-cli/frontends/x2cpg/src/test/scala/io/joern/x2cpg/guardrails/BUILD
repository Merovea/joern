load("//bazel:scala.bzl", "scala_library")

scala_library(
    name = "guardrails",
    srcs = glob(["**/*.scala"]),
    visibility = ["//visibility:public"],
    deps = [
        "//bazel/reexports:io_shiftleft_codepropertygraph_with_deps",
        "//joern-cli/frontends/x2cpg:x2cpg",
        "//semanticcpg",
        "@maven//:com_lihaoyi_ujson_3",
    ],
)
