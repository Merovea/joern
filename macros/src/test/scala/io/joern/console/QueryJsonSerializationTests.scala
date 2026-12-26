package io.joern.console

import io.shiftleft.codepropertygraph.generated.Cpg
import io.shiftleft.semanticcpg.language.*
import org.scalatest.matchers.should
import org.scalatest.wordspec.AnyWordSpec

class QueryJsonSerializationTests extends AnyWordSpec with should.Matchers {

  "QueryJsonSerialization" should {
    "serialize queries to json" in {
      val query = Query(
        name = "a-name",
        author = "an-author",
        title = "a-title",
        description = "a-description",
        score = 2.5,
        traversal = { cpg =>
          cpg.method
        },
        traversalAsString = "cpg.method",
        tags = List("tag1", "tag2"),
        language = "c",
        codeExamples = CodeExamples(List("pos"), List("neg")),
        multiFileCodeExamples = MultiFileCodeExamples(List(List(CodeSnippet("content", "file.c"))), List())
      )
      QueryJsonSerialization.write(List(query)) shouldBe
        """[{"name":"a-name","author":"an-author","title":"a-title","description":"a-description","score":2.5,"traversal":{},"traversalAsString":"cpg.method","tags":["tag1","tag2"],"language":"c","codeExamples":{"positive":["pos"],"negative":["neg"]},"multiFileCodeExamples":{"positive":[[{"content":"content","filename":"file.c"}]],"negative":[]}}]"""
    }

    "contract query json shape" in {
      val query = Query(
        name = "contract-name",
        author = "contract-author",
        title = "contract-title",
        description = "contract-description",
        score = 1.0,
        traversal = { cpg =>
          cpg.call
        },
        traversalAsString = "cpg.call",
        tags = List("tag"),
        language = "c",
        codeExamples = CodeExamples(List("positive"), List()),
        multiFileCodeExamples = MultiFileCodeExamples(List(), List())
      )
      val parsed = ujson.read(QueryJsonSerialization.write(List(query)))
      parsed.arr.length shouldBe 1
      val serialized = parsed.arr.head.obj
      serialized.keySet.toList.sorted shouldBe List(
        "author",
        "codeExamples",
        "description",
        "language",
        "multiFileCodeExamples",
        "name",
        "score",
        "tags",
        "title",
        "traversal",
        "traversalAsString"
      )
      serialized.keys.toList shouldBe List(
        "name",
        "author",
        "title",
        "description",
        "score",
        "traversal",
        "traversalAsString",
        "tags",
        "language",
        "codeExamples",
        "multiFileCodeExamples"
      )
      serialized("traversal") shouldBe ujson.Obj()
    }
  }

}
