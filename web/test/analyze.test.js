// Reads test-project the way the page does, and checks what the map is drawn from.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Parser, Language } from 'web-tree-sitter';

const at = path => fileURLToPath(new URL(path, import.meta.url));
const project = at('../../test-project');
const code = { module: { exports: {} } };
vm.runInNewContext(fs.readFileSync(at('../src/analyze.js'), 'utf8'), code);
const Analyze = code.module.exports;

let model;
const names = list => [...list].map(d => d.name).sort();
const screen = name => model.bundles.find(b => b.name === name);

before(async () => {
  await Parser.init();
  const kotlin = await Language.load(at('../node_modules/@tree-sitter-grammars/tree-sitter-kotlin/tree-sitter-kotlin.wasm'));
  const swift = await Language.load(at('../node_modules/tree-sitter-wasms/out/tree-sitter-swift.wasm'));
  const parser = new Parser();
  const files = fs.readdirSync(project, { recursive: true }).filter(f => /\.(kt|swift)$/.test(f) && !f.startsWith('generated')).map(path => {
    const text = fs.readFileSync(`${project}/${path}`, 'utf8'), isSwift = path.endsWith('.swift');
    parser.setLanguage(isSwift ? swift : kotlin);
    return Analyze.parseFile(path, text, parser.parse(isSwift ? text : Analyze.prep(text)));
  });
  model = Analyze.buildModel(files);
});

test('a screen is grouped with its view model, state and own components, on both platforms', () => {
  const notes = screen('Notes');
  assert.deepEqual(names(notes.screens), ['NotesScreen', 'NotesView']);
  assert.deepEqual(names(notes.vms), ['NotesViewModel']);
  assert.deepEqual(names(notes.states), ['NotesUiState']);
  assert.ok(names(notes.parts).includes('NoteCard'));
});

test('navigation leads from the list to the detail screen', () => {
  assert.deepEqual(names(screen('Notes').to.keys()), ['Note Detail']);
});

test('a component used by two screens is shared, and knows both', () => {
  const shared = model.shared.find(s => s.d.name === 'AppButton');
  assert.deepEqual(names(shared.users), ['Note Detail', 'Notes']);
});

test('every preview is found, also private ones and several in one file', () => {
  assert.deepEqual(names(model.previews.map(p => p.d)), ['AppButtonPreview', 'NotesScreenLoadingPreview', 'NotesScreenPreview']);
});

test('new Kotlin syntax does not hide the functions around it', () => {
  const file = model.files.find(f => f.name === 'AppButton.kt');
  assert.deepEqual(names(file.decls.filter(d => !d.parent && /function/.test(d.kind))), ['AppButton', 'AppButtonPreview', 'buttonColors']);
});
