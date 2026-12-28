package io.shiftleft.semanticcpg.guardrails

import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}
import java.security.MessageDigest

object LeanObservationSupport {

  final case class Manifest(
    fileName: String,
    implementation: String,
    invariant: String,
    subject: String,
    mode: String,
    inputPath: String,
    inputSha256: String,
    data: ujson.Value
  )

  def normalizeLf(text: String): String =
    text.replace("\r\n", "\n").replace("\r", "\n")

  def sha256Lf(text: String): String = {
    val digest = MessageDigest.getInstance("SHA-256").digest(normalizeLf(text).getBytes(StandardCharsets.UTF_8))
    digest.map(byteValue => f"${byteValue & 0xff}%02x").mkString
  }

  def sha256FileLf(path: Path): String =
    sha256Lf(Files.readString(path, StandardCharsets.UTF_8))

  def observeEnabled: Boolean =
    sys.env.get("GUARDRAILS_LEAN_OBSERVE").contains("1")

  def implementationCommit(): Option[String] =
    sys.env.get("GUARDRAILS_IMPLEMENTATION_COMMIT").filter(value => value.matches("[0-9a-f]{40}"))

  def writeManifest(root: Path, manifest: Manifest): Unit = {
    if (observeEnabled) {
      val commit = implementationCommit().getOrElse {
        throw new IllegalStateException("GUARDRAILS_IMPLEMENTATION_COMMIT must be 40 lowercase hex")
      }
      val directory = root.resolve("guardrails/reports/lean/observations").resolve(manifest.implementation)
      Files.createDirectories(directory)
      val payload = ujson.Obj(
        "version"              -> 1,
        "implementation"       -> manifest.implementation,
        "invariant"            -> manifest.invariant,
        "subject"              -> manifest.subject,
        "mode"                 -> manifest.mode,
        "implementationCommit" -> commit,
        "inputPath"            -> manifest.inputPath,
        "inputSha256"          -> manifest.inputSha256,
        "data"                 -> manifest.data
      )
      Files.writeString(
        directory.resolve(manifest.fileName),
        ujson.write(payload, indent = 2) + "\n",
        StandardCharsets.UTF_8
      )
    }
  }

  def writeContractManifest(
    root: Path,
    fileName: String,
    invariant: String,
    subject: String,
    mode: String,
    inputPath: String,
    data: ujson.Value
  ): Unit =
    writeManifest(
      root,
      Manifest(
        fileName,
        "scala-oracle",
        invariant,
        subject,
        mode,
        inputPath,
        sha256FileLf(root.resolve(inputPath)),
        data
      )
    )

}
