package io.joern.x2cpg.utils

import com.sun.net.httpserver.{HttpExchange, HttpServer}
import io.joern.x2cpg.guardrails.{GuardrailRepoRoot, GuardrailRuntimeReport}
import io.shiftleft.semanticcpg.utils.FileUtil
import org.scalatest.matchers.should.Matchers
import org.scalatest.wordspec.AnyWordSpec

import java.io.IOException
import java.net.{InetSocketAddress, ServerSocket}
import java.nio.charset.StandardCharsets
import java.nio.file.{Files, Path}
import java.util.concurrent.ExecutionException
import scala.util.Using

object ArtifactFetcherFaultTests {

  private val body = "hello".getBytes(StandardCharsets.UTF_8)

  def withLoopback(test: String => Unit): Unit = {
    val server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0)
    server.createContext(
      "/status/404",
      (exchange: HttpExchange) => {
        exchange.sendResponseHeaders(404, -1)
        exchange.close()
      }
    )
    server.createContext(
      "/status/429",
      (exchange: HttpExchange) => {
        exchange.getResponseHeaders.add("Retry-After", "1")
        exchange.sendResponseHeaders(429, -1)
        exchange.close()
      }
    )
    server.createContext(
      "/status/500",
      (exchange: HttpExchange) => {
        exchange.sendResponseHeaders(500, -1)
        exchange.close()
      }
    )
    server.createContext(
      "/status/503",
      (exchange: HttpExchange) => {
        exchange.sendResponseHeaders(503, -1)
        exchange.close()
      }
    )
    server.createContext(
      "/ok",
      (exchange: HttpExchange) => {
        exchange.sendResponseHeaders(200, body.length.toLong)
        exchange.getResponseBody.write(body)
        exchange.close()
      }
    )
    server.createContext(
      "/drop",
      (exchange: HttpExchange) => {
        exchange.close()
      }
    )
    server.start()
    try test(s"http://127.0.0.1:${server.getAddress.getPort}")
    finally server.stop(0)
  }

  def regularFileCount(dir: Path): Long =
    Using.resource(Files.walk(dir)) { stream =>
      stream.filter(path => Files.isRegularFile(path)).count()
    }

  def isIOExceptionChain(error: Throwable): Boolean = {
    if (error == null) false
    else if (error.isInstanceOf[IOException]) true
    else if (error.isInstanceOf[ExecutionException]) isIOExceptionChain(error.getCause)
    else false
  }

}

class ArtifactFetcherFaultTests extends AnyWordSpec with Matchers {

  import ArtifactFetcherFaultTests.*

  private val expectedHash = HashUtil.sha256(body)

  val scenarioId: String           = "artifact-network"
  val executedRules: List[String]  = List("artifact-outcome-contract")
  val executedFaults: List[String] = List("network-faults")

  private def fetch(test: (Path, ArtifactFetcher) => Unit): Unit = {
    FileUtil.usingTemporaryDirectory("artifact-fault-cache") { cacheDir =>
      val fetcher = ArtifactFetcher(cacheDir)
      test(cacheDir, fetcher)
    }
  }

  private def handlers: Map[String, () => Unit] = Map(
    "http-404" -> (() =>
      withLoopback { baseUrl =>
        fetch((_, fetcher) => {
          fetcher.fetch(HttpArtifact(s"$baseUrl/status/404", expectedHash)) shouldBe None
        })
      }
    ),
    "http-429" -> (() =>
      withLoopback { baseUrl =>
        fetch((_, fetcher) => {
          an[RetryableDownloadException] should be thrownBy fetcher.fetch(
            HttpArtifact(s"$baseUrl/status/429", expectedHash)
          )
        })
      }
    ),
    "http-500" -> (() =>
      withLoopback { baseUrl =>
        fetch((_, fetcher) => {
          an[RetryableDownloadException] should be thrownBy fetcher.fetch(
            HttpArtifact(s"$baseUrl/status/500", expectedHash)
          )
        })
      }
    ),
    "http-503" -> (() =>
      withLoopback { baseUrl =>
        fetch((_, fetcher) => {
          an[RetryableDownloadException] should be thrownBy fetcher.fetch(
            HttpArtifact(s"$baseUrl/status/503", expectedHash)
          )
        })
      }
    ),
    "wrong-hash" -> (() =>
      withLoopback { baseUrl =>
        fetch((cacheDir, fetcher) => {
          fetcher.fetch(HttpArtifact(s"$baseUrl/ok", "0" * 64)) shouldBe None
          regularFileCount(cacheDir) shouldBe 0L
        })
      }
    ),
    "dropped-connection" -> (() =>
      withLoopback { baseUrl =>
        fetch((_, fetcher) => {
          val error = intercept[Throwable] {
            fetcher.fetch(HttpArtifact(s"$baseUrl/drop", expectedHash))
          }
          isIOExceptionChain(error) shouldBe true
        })
      }
    ),
    "refused-port" -> (() => {
      val socket = new ServerSocket(0)
      val port   = socket.getLocalPort
      socket.close()
      FileUtil.usingTemporaryDirectory("artifact-fault-cache") { cacheDir =>
        val fetcher = ArtifactFetcher(cacheDir)
        val error   = intercept[Throwable] {
          fetcher.fetch(HttpArtifact(s"http://127.0.0.1:$port/artifact.jar", expectedHash))
        }
        isIOExceptionChain(error) shouldBe true
      }
    })
  )

  "ArtifactFetcherFaultTests" should {

    "artifact-network match every network chaos scenario against the loopback contract" in {
      val root     = GuardrailRepoRoot.resolve()
      val manifest =
        ujson.read(Files.readString(root.resolve("guardrails/chaos/scenarios.json"), StandardCharsets.UTF_8))
      val ownScenarios = manifest("scenarios").arr.filter { scenario =>
        scenario("providers")("scala")("testClass").str == "ArtifactFetcherFaultTests"
      }
      ownScenarios.size shouldBe 7
      ownScenarios.foreach { scenario =>
        val handlerId = scenario("handler").str
        val testName  = scenario("providers")("scala")("testName").str
        testName should not be empty
        scenario("dependency").str shouldBe "network"
        handlers.getOrElse(handlerId, fail(s"missing network handler $handlerId"))()
        GuardrailRuntimeReport.writeChaos(
          root,
          scenario("id").str,
          scenario("dependency").str,
          handlerId,
          scenario("providers")("scala")("testClass").str,
          testName
        )
      }
      val mode = if (sys.env.get("GUARDRAILS_DST_NIGHTLY").contains("1")) "nightly" else "smoke"
      GuardrailRuntimeReport.writeDst(root, scenarioId, mode, Nil, executedRules.sorted, executedFaults.sorted)
    }

  }

}
