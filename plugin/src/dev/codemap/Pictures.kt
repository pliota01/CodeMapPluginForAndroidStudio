package dev.codemap

import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import javax.imageio.ImageIO

/** A preview as PNG, no larger than the map can use. */
fun previewPng(source: BufferedImage): ByteArray {
    val k = minOf(1.0, 1400.0 / source.height, 1000.0 / source.width); var image = source
    if (k < 1) { image = BufferedImage((source.width * k).toInt(), (source.height * k).toInt(), BufferedImage.TYPE_INT_ARGB); image.createGraphics().apply { setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC); drawImage(source, 0, 0, image.width, image.height, null); dispose() } }
    return ByteArrayOutputStream().also { ImageIO.write(image, "png", it) }.toByteArray()
}
