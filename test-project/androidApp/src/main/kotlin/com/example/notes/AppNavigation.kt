package com.example.notes

import androidx.compose.runtime.Composable
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import com.example.notes.detail.NoteDetailScreen
import com.example.notes.detail.NoteDetailViewModel
import com.example.notes.notes.NotesScreen
import com.example.notes.notes.NotesViewModel

object NotesRoute
data class NoteDetailRoute(val title: String)

@Composable
fun AppNavigation(navController: androidx.navigation.NavHostController) {
    NavHost(navController, startDestination = NotesRoute) {
        composable<NotesRoute> { NotesScreen(NotesViewModel(), onOpen = { navController.navigate(NoteDetailRoute(it)) }) }
        composable<NoteDetailRoute> { NoteDetailScreen(NoteDetailViewModel(), onBack = { navController.popBackStack() }) }
    }
}
