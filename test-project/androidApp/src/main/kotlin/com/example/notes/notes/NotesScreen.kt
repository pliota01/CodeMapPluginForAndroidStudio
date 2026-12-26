package com.example.notes.notes

import androidx.compose.runtime.Composable
import androidx.compose.ui.tooling.preview.Preview
import com.example.notes.common.AppButton

@Composable
fun NotesScreen(viewModel: NotesViewModel, onOpen: (String) -> Unit) {
    NotesContent(viewModel.state, onOpen)
}

@Composable
private fun NotesContent(state: NotesUiState, onOpen: (String) -> Unit) {
    state.titles.forEach { NoteCard(it, onClick = { onOpen(it) }) }
    AppButton("New note", onClick = {})
}

@Preview
@Composable
private fun NotesScreenPreview() {
    NotesScreen(NotesViewModel(), onOpen = {})
}

@Preview
@Composable
private fun NotesScreenLoadingPreview() {
    NotesScreen(NotesViewModel(), onOpen = {})
}
