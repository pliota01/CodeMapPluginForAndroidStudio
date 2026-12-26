package com.example.notes.detail

import androidx.compose.runtime.Composable
import com.example.notes.common.AppButton

@Composable
fun NoteDetailScreen(viewModel: NoteDetailViewModel, onBack: () -> Unit) {
    println(viewModel.state.text)
    AppButton("Back", onClick = onBack)
}
