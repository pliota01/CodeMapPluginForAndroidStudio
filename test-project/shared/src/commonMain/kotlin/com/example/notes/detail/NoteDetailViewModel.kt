package com.example.notes.detail

data class NoteDetailUiState(val text: String = "")

class NoteDetailViewModel {
    val state = NoteDetailUiState()
}
