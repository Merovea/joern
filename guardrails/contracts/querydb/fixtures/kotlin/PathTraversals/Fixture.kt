
import java.io.*
import java.nio.file.Paths
import java.util.zip.ZipFile

fun unzip(zipFilePath: File, destDirectory: String) {
    val BUFFER_SIZE = 4096
    ZipFile(zipFilePath).use { zip ->
        zip.entries().asSequence().forEach { entry ->
            val zipEntryInputStream = zip.getInputStream(entry)

            val fileForEntry = File(destDirectory, entry.getName())
            val entryOutStream = FileOutputStream(fileForEntry)

            val bos = BufferedOutputStream(entryOutStream)
            val bytesIn = ByteArray(BUFFER_SIZE)
            var read: Int
            while (zipEntryInputStream.read(bytesIn).also { read = it } != -1) {
                bos.write(bytesIn, 0, read)
            }
            bos.close()

            zipEntryInputStream.close()
        }
    }
}

fun main() {

    val zp = File("slip.zip")
    unzip(zp, "extract")
}
