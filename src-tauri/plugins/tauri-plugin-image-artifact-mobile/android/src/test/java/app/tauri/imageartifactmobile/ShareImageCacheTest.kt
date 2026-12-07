package app.tauri.imageartifactmobile

import java.io.File
import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ShareImageCacheTest {
  @get:Rule
  val temporaryFolder = TemporaryFolder()

  @Test
  fun repeatedFileNamesKeepEachImageAndDisplayName() {
    val cacheDir = temporaryFolder.newFolder("cache")
    val fileName = "阅读报告.png"
    val firstBytes = byteArrayOf(1, 2, 3)
    val secondBytes = byteArrayOf(4, 5, 6, 7)

    val first = writeTempShareImage(cacheDir, fileName, firstBytes)
    val second = writeTempShareImage(cacheDir, fileName, secondBytes)

    assertNotEquals(first.parentFile, second.parentFile)
    assertEquals(fileName, first.name)
    assertEquals(fileName, second.name)
    assertArrayEquals(firstBytes, first.readBytes())
    assertArrayEquals(secondBytes, second.readBytes())
  }

  @Test
  fun concurrentFileNamesKeepAllImages() {
    val cacheDir = temporaryFolder.newFolder("cache")
    val count = 12
    val ready = CountDownLatch(count)
    val start = CountDownLatch(1)
    val executor = Executors.newFixedThreadPool(count)
    val expected = (0 until count).map { index -> ByteArray(8192 + index) { index.toByte() } }

    try {
      val futures = expected.map { bytes ->
        executor.submit(Callable {
          ready.countDown()
          check(start.await(10, TimeUnit.SECONDS))
          writeTempShareImage(cacheDir, "report.png", bytes)
        })
      }
      assertTrue(ready.await(10, TimeUnit.SECONDS))
      start.countDown()
      val files = futures.map { it.get(10, TimeUnit.SECONDS) }

      assertEquals(count, files.map { it.parentFile }.toSet().size)
      files.forEachIndexed { index, file ->
        assertEquals("report.png", file.name)
        assertArrayEquals(expected[index], file.readBytes())
      }
    } finally {
      start.countDown()
      executor.shutdownNow()
      assertTrue(executor.awaitTermination(10, TimeUnit.SECONDS))
    }
  }

  @Test
  fun cacheRootFileIsNotOverwritten() {
    val cacheDir = temporaryFolder.newFolder("cache")
    val blocker = File(cacheDir, "image-artifacts")
    val originalBytes = byteArrayOf(9, 8, 7, 6)
    blocker.writeBytes(originalBytes)

    try {
      writeTempShareImage(cacheDir, "report.png", byteArrayOf(1, 2, 3))
      fail("缓存根路径为文件时应当失败。")
    } catch (_: IOException) {
      assertTrue(blocker.isFile)
      assertArrayEquals(originalBytes, blocker.readBytes())
    }
  }
}
