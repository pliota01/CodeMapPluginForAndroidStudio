package com.example.notes.common

import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview

@Composable
fun AppButton(label: String, onClick: () -> Unit) {
    val [container, content] = buttonColors()
    println(label + container + content)
}

private fun buttonColors() = Pair("blue", "white")

@Preview
@Composable
private fun AppButtonPreview() {
    AppButton("Save", onClick = {})
}
