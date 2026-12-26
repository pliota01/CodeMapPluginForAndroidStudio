package com.example.notes.notes

data class NotesUiState(val titles: List<String> = emptyList(), val loading: Boolean = false)

class NotesViewModel {
    val state = NotesUiState()
}
