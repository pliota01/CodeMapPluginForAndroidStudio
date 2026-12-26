import SwiftUI

struct NotesView: View {
    let viewModel: NotesViewModel

    var body: some View {
        VStack {
            ForEach(viewModel.state.titles, id: \.self) { title in
                NoteRowView(title: title)
            }
        }
    }
}

struct NoteRowView: View {
    let title: String
    var body: some View { Text(title) }
}
