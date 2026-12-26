import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.URL

fun fn1() {
    val url = URL("http://phrack.org")
    val connection = url.openConnection()
    BufferedReader(InputStreamReader(connection.getInputStream())).use { inp ->
        var line: String?
        while (inp.readLine().also { line = it } != null) {
            println(line)
        }
    }
}
